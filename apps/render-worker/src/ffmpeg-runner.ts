import { spawn } from 'child_process';

export interface FfmpegProgress {
  frame: number;
  outTimeSec: number;
  fps: number;
}

export interface FfmpegRunResult {
  cancelled: boolean;
  exitCode: number | null;
  stderrTail: string;
}

/** Runs ffmpeg, streaming `-progress pipe:1` output; aborting the signal SIGKILLs the child. */
export function runFfmpeg(
  ffmpegPath: string,
  args: string[],
  opts: { signal: AbortSignal; onProgress: (p: FfmpegProgress) => void }
): Promise<FfmpegRunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderrTail = '';
    let buffer = '';
    let current: Partial<FfmpegProgress> = {};
    let cancelled = false;

    const onAbort = () => {
      cancelled = true;
      child.kill('SIGKILL');
    };
    if (opts.signal.aborted) onAbort();
    else opts.signal.addEventListener('abort', onAbort, { once: true });

    child.stdout.on('data', (chunk: Buffer) => {
      buffer += chunk.toString();
      let nl: number;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        const eq = line.indexOf('=');
        if (eq < 0) continue;
        const key = line.slice(0, eq);
        const value = line.slice(eq + 1);
        if (key === 'frame') current.frame = parseInt(value, 10) || 0;
        else if (key === 'fps') current.fps = parseFloat(value) || 0;
        else if (key === 'out_time_us' || key === 'out_time_ms') {
          // ffmpeg reports microseconds for both keys
          const us = parseInt(value, 10);
          if (Number.isFinite(us) && us >= 0) current.outTimeSec = us / 1_000_000;
        } else if (key === 'progress') {
          opts.onProgress({
            frame: current.frame ?? 0,
            fps: current.fps ?? 0,
            outTimeSec: current.outTimeSec ?? 0,
          });
          current = {};
        }
      }
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderrTail = (stderrTail + chunk.toString()).slice(-4000);
    });
    child.on('error', (e) => {
      opts.signal.removeEventListener('abort', onAbort);
      reject(new Error(`Could not start ffmpeg (${ffmpegPath}): ${e.message}`));
    });
    child.on('close', (code) => {
      opts.signal.removeEventListener('abort', onAbort);
      resolve({ cancelled, exitCode: code, stderrTail });
    });
  });
}
