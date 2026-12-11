import { spawn } from 'child_process';

export interface ProbeResult {
  hasVideo: boolean;
  hasAudio: boolean;
  durationSec: number | null;
}

export function probeFile(ffprobePath: string, file: string): Promise<ProbeResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(ffprobePath, ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', file], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', (e) => reject(new Error(`Could not run ffprobe (${ffprobePath}): ${e.message}`)));
    child.on('close', (code) => {
      if (code !== 0) return reject(new Error(`ffprobe failed for ${file}: ${err.trim().slice(-300)}`));
      try {
        const data = JSON.parse(out) as {
          streams?: { codec_type?: string; disposition?: { attached_pic?: number } }[];
          format?: { duration?: string };
        };
        const streams = data.streams ?? [];
        const duration = data.format?.duration ? parseFloat(data.format.duration) : NaN;
        resolve({
          hasVideo: streams.some((s) => s.codec_type === 'video'),
          hasAudio: streams.some((s) => s.codec_type === 'audio'),
          durationSec: Number.isFinite(duration) ? duration : null,
        });
      } catch (e) {
        reject(new Error(`ffprobe returned unparseable output for ${file}: ${(e as Error).message}`));
      }
    });
  });
}
