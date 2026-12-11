import { spawn } from 'child_process';
import { MediaMetadata, MediaType } from '@ai-video-studio/shared-types';

/** Content problem with the file itself (not retryable). */
export class MediaValidationError extends Error {}

export interface FfprobeStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  r_frame_rate?: string;
  avg_frame_rate?: string;
  sample_rate?: string;
  channels?: number;
  duration?: string;
  bit_rate?: string;
  disposition?: { attached_pic?: number };
}
export interface FfprobeOutput {
  streams?: FfprobeStream[];
  format?: { duration?: string; bit_rate?: string; format_name?: string };
}

export function runFfprobe(ffprobePath: string, file: string): Promise<FfprobeOutput> {
  return new Promise((resolve, reject) => {
    const child = spawn(ffprobePath, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (d: Buffer) => (out += d.toString('utf8')));
    child.stderr.on('data', (d: Buffer) => (err += d.toString('utf8')));
    child.on('error', (e) => reject(new Error(`Could not start ffprobe (${ffprobePath}): ${e.message}`)));
    child.on('close', (code) => {
      if (code !== 0) {
        return reject(new MediaValidationError(`ffprobe could not read the file: ${err.trim().split('\n')[0] || `exit ${code}`}`));
      }
      try {
        resolve(JSON.parse(out) as FfprobeOutput);
      } catch {
        reject(new MediaValidationError('ffprobe returned unreadable output'));
      }
    });
  });
}

/** Parses an ffprobe rational ("30000/1001") into a number; returns undefined for 0/0, 0 or garbage. */
export function parseFrameRate(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const m = /^(\d+(?:\.\d+)?)(?:\/(\d+(?:\.\d+)?))?$/.exec(value.trim());
  if (!m) return undefined;
  const num = parseFloat(m[1]);
  const den = m[2] === undefined ? 1 : parseFloat(m[2]);
  if (!isFinite(num) || !isFinite(den) || den === 0 || num === 0) return undefined;
  const fps = num / den;
  if (fps > 1000) return undefined;
  return Math.round(fps * 1000) / 1000;
}

function toPositiveNumber(v: string | number | undefined): number | undefined {
  if (v === undefined) return undefined;
  const n = typeof v === 'number' ? v : parseFloat(v);
  return isFinite(n) && n > 0 ? n : undefined;
}

export interface ProbeResult {
  metadata: MediaMetadata;
  hasAudio: boolean;
  hasVideo: boolean;
  /** Duration of the audio stream (falls back to the container) used to size waveform buckets. */
  audioDuration?: number;
}

/**
 * Converts raw ffprobe output into validated metadata for the declared media type.
 * Throws MediaValidationError when the content does not match the declared type — there is no fallback metadata.
 */
export function interpretProbe(probe: FfprobeOutput, type: MediaType, maxDurationSeconds: number): ProbeResult {
  const streams = probe.streams ?? [];
  const video = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
  const audio = streams.find((s) => s.codec_type === 'audio');
  const containerDuration = toPositiveNumber(probe.format?.duration);
  const metadata: MediaMetadata = {};

  if (type === MediaType.IMAGE) {
    if (!video || !video.width || !video.height) throw new MediaValidationError('File is not a valid image');
    metadata.width = video.width;
    metadata.height = video.height;
    metadata.codec = video.codec_name;
    metadata.aspectRatio = aspectRatio(video.width, video.height);
    return { metadata, hasAudio: false, hasVideo: true };
  }

  if (!containerDuration) throw new MediaValidationError('Could not determine the media duration');
  if (containerDuration > maxDurationSeconds) {
    throw new MediaValidationError(
      `Media is ${Math.round(containerDuration)}s long; the maximum allowed duration is ${maxDurationSeconds}s`
    );
  }
  metadata.duration = Math.round(containerDuration * 1000) / 1000;
  const bitrate = toPositiveNumber(probe.format?.bit_rate);
  if (bitrate) metadata.bitrate = Math.round(bitrate);

  if (type === MediaType.VIDEO) {
    if (!video || !video.width || !video.height) throw new MediaValidationError('File contains no video stream');
    metadata.width = video.width;
    metadata.height = video.height;
    metadata.codec = video.codec_name;
    metadata.aspectRatio = aspectRatio(video.width, video.height);
    const fps = parseFrameRate(video.r_frame_rate) ?? parseFrameRate(video.avg_frame_rate);
    if (fps) metadata.fps = fps;
  } else if (!audio) {
    throw new MediaValidationError('File contains no audio stream');
  }

  if (audio) {
    metadata.audioCodec = audio.codec_name;
    const sr = toPositiveNumber(audio.sample_rate);
    if (sr) metadata.sampleRate = Math.round(sr);
    if (audio.channels) metadata.channels = audio.channels;
  }

  return {
    metadata,
    hasAudio: !!audio,
    hasVideo: !!video,
    audioDuration: toPositiveNumber(audio?.duration) ?? containerDuration,
  };
}

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}
export function aspectRatio(w: number, h: number): string {
  const g = gcd(w, h);
  return `${w / g}:${h / g}`;
}
