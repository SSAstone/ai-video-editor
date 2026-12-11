import * as fs from 'fs';

function fromInstaller(pkg: string): string | undefined {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const p = require(pkg)?.path as string | undefined;
    return p && fs.existsSync(p) ? p : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Resolves the ffmpeg/ffprobe binary: an explicit FFMPEG_PATH wins, otherwise the bundled
 * installer package is used (the default value 'ffmpeg' means "not configured").
 */
export function resolveFfmpegPath(configured?: string): string {
  if (configured && configured !== 'ffmpeg') return configured;
  return fromInstaller('@ffmpeg-installer/ffmpeg') ?? 'ffmpeg';
}

export function resolveFfprobePath(configured?: string): string {
  if (configured && configured !== 'ffprobe') return configured;
  return fromInstaller('@ffprobe-installer/ffprobe') ?? 'ffprobe';
}
