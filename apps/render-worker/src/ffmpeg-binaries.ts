/**
 * Resolves the ffmpeg / ffprobe executables. An explicit FFMPEG_PATH / FFPROBE_PATH (anything other
 * than the bare default name) always wins; otherwise the binaries bundled through
 * @ffmpeg-installer / @ffprobe-installer are used, and finally whatever is on PATH.
 */
function bundled(pkg: string): string | undefined {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require(pkg) as { path?: string };
    return mod.path || undefined;
  } catch {
    return undefined;
  }
}

export function resolveFfmpegPath(configured?: string): string {
  if (configured && configured !== 'ffmpeg') return configured;
  return bundled('@ffmpeg-installer/ffmpeg') ?? 'ffmpeg';
}

export function resolveFfprobePath(configured?: string): string {
  if (configured && configured !== 'ffprobe') return configured;
  return bundled('@ffprobe-installer/ffprobe') ?? 'ffprobe';
}
