import { spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { MediaType } from '@ai-video-studio/shared-types';

/** Frame position for video thumbnails: min(1s, duration/2). */
export function thumbnailTimestamp(durationSeconds: number): number {
  return Math.round(Math.min(1, durationSeconds / 2) * 1000) / 1000;
}

/** Renders a resized JPEG thumbnail (max 640px wide, never upscaled) to `outFile` atomically. */
export async function generateThumbnail(
  ffmpegPath: string,
  input: string,
  outFile: string,
  type: MediaType,
  durationSeconds?: number
): Promise<void> {
  await fs.promises.mkdir(path.dirname(outFile), { recursive: true });
  const tmp = `${outFile}.tmp-${process.pid}.jpg`;
  const args = ['-v', 'error', '-nostdin', '-y'];
  if (type === MediaType.VIDEO) args.push('-ss', String(thumbnailTimestamp(durationSeconds ?? 0)));
  args.push('-i', input, '-frames:v', '1', '-vf', "scale='min(640,iw)':-2", '-q:v', '3', tmp);

  await new Promise<void>((resolve, reject) => {
    const child = spawn(ffmpegPath, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    child.stderr.on('data', (d: Buffer) => (err += d.toString('utf8')));
    child.on('error', (e) => reject(new Error(`Could not start ffmpeg (${ffmpegPath}): ${e.message}`)));
    child.on('close', (code) =>
      code === 0 ? resolve() : reject(new Error(`ffmpeg thumbnail failed: ${err.trim().split('\n')[0] || `exit ${code}`}`))
    );
  });

  const stat = await fs.promises.stat(tmp).catch(() => null);
  if (!stat || stat.size === 0) {
    await fs.promises.rm(tmp, { force: true });
    throw new Error('ffmpeg produced no thumbnail frame');
  }
  await fs.promises.rename(tmp, outFile);
}
