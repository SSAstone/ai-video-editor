import { spawn } from 'child_process';

export const PEAK_SAMPLE_RATE = 8000;

/** Number of waveform buckets for a given duration: ~10 per second, clamped to [100, 2000]. */
export function bucketCount(durationSeconds: number): number {
  return Math.min(2000, Math.max(100, Math.round(durationSeconds * 10)));
}

/**
 * Streaming peak accumulator over mono s16le PCM. Constant memory: only `buckets` numbers are kept
 * regardless of how much audio flows through.
 */
export class PeakAccumulator {
  private readonly peaks: Float64Array;
  private sampleIndex = 0;
  private carry: Buffer | null = null;

  constructor(
    private readonly buckets: number,
    private readonly expectedSamples: number
  ) {
    if (buckets < 1 || expectedSamples < 1) throw new Error('PeakAccumulator needs positive buckets and expectedSamples');
    this.peaks = new Float64Array(buckets);
  }

  push(chunk: Buffer): void {
    let buf = chunk;
    if (this.carry) {
      buf = Buffer.concat([this.carry, chunk]);
      this.carry = null;
    }
    const usable = buf.length - (buf.length % 2);
    if (usable !== buf.length) this.carry = buf.subarray(usable);
    for (let o = 0; o < usable; o += 2) {
      const v = Math.abs(buf.readInt16LE(o));
      const bucket = Math.min(this.buckets - 1, Math.floor((this.sampleIndex * this.buckets) / this.expectedSamples));
      if (v > this.peaks[bucket]) this.peaks[bucket] = v;
      this.sampleIndex++;
    }
  }

  get samplesSeen(): number {
    return this.sampleIndex;
  }

  /** Peaks normalised to 0..1 against the loudest bucket (all zeros for pure silence). */
  result(): number[] {
    let max = 0;
    for (const p of this.peaks) if (p > max) max = p;
    return Array.from(this.peaks, (p) => (max > 0 ? Math.round((p / max) * 1000) / 1000 : 0));
  }
}

/** Decodes the audio of `file` to mono 8 kHz PCM via ffmpeg and returns real peak buckets. */
export function computeWaveformPeaks(ffmpegPath: string, file: string, durationSeconds: number): Promise<number[]> {
  return new Promise((resolve, reject) => {
    const acc = new PeakAccumulator(bucketCount(durationSeconds), Math.max(1, Math.round(durationSeconds * PEAK_SAMPLE_RATE)));
    const child = spawn(
      ffmpegPath,
      ['-v', 'error', '-nostdin', '-i', file, '-vn', '-ac', '1', '-ar', String(PEAK_SAMPLE_RATE), '-f', 's16le', 'pipe:1'],
      { stdio: ['ignore', 'pipe', 'pipe'] }
    );
    let err = '';
    child.stdout.on('data', (d: Buffer) => acc.push(d));
    child.stderr.on('data', (d: Buffer) => (err += d.toString('utf8')));
    child.on('error', (e) => reject(new Error(`Could not start ffmpeg (${ffmpegPath}): ${e.message}`)));
    child.on('close', (code) => {
      if (code !== 0) return reject(new Error(`ffmpeg waveform decode failed: ${err.trim().split('\n')[0] || `exit ${code}`}`));
      if (acc.samplesSeen === 0) return reject(new Error('ffmpeg decoded no audio samples'));
      resolve(acc.result());
    });
  });
}
