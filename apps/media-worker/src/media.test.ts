import { describe, expect, it } from 'vitest';
import { MediaType, sanitizeFilename, validateUpload } from '@ai-video-studio/shared-types';
import { aspectRatio, interpretProbe, MediaValidationError, parseFrameRate } from './probe';
import { bucketCount, PeakAccumulator } from './peaks';
import { thumbnailTimestamp } from './thumbnail';
import { resolveInsideRoot } from './processor';

describe('parseFrameRate', () => {
  it('parses rationals', () => {
    expect(parseFrameRate('30/1')).toBe(30);
    expect(parseFrameRate('30000/1001')).toBeCloseTo(29.97, 2);
    expect(parseFrameRate('25')).toBe(25);
  });
  it('rejects 0/0, zero and garbage', () => {
    expect(parseFrameRate('0/0')).toBeUndefined();
    expect(parseFrameRate('0/1')).toBeUndefined();
    expect(parseFrameRate('abc')).toBeUndefined();
    expect(parseFrameRate(undefined)).toBeUndefined();
  });
});

describe('interpretProbe', () => {
  const video = { codec_type: 'video', codec_name: 'h264', width: 1920, height: 1080, r_frame_rate: '30000/1001' };
  const audio = { codec_type: 'audio', codec_name: 'aac', sample_rate: '48000', channels: 2 };

  it('extracts video metadata', () => {
    const r = interpretProbe({ streams: [video, audio], format: { duration: '12.5', bit_rate: '800000' } }, MediaType.VIDEO, 100);
    expect(r.metadata).toMatchObject({ duration: 12.5, width: 1920, height: 1080, codec: 'h264', audioCodec: 'aac', sampleRate: 48000, channels: 2, bitrate: 800000, aspectRatio: '16:9' });
    expect(r.metadata.fps).toBeCloseTo(29.97, 2);
    expect(r.hasAudio).toBe(true);
  });
  it('enforces max duration', () => {
    expect(() => interpretProbe({ streams: [video], format: { duration: '200' } }, MediaType.VIDEO, 100)).toThrow(MediaValidationError);
  });
  it('rejects audio file without audio stream and video without video stream', () => {
    expect(() => interpretProbe({ streams: [video], format: { duration: '1' } }, MediaType.AUDIO, 100)).toThrow(/no audio/);
    expect(() => interpretProbe({ streams: [audio], format: { duration: '1' } }, MediaType.VIDEO, 100)).toThrow(/no video/);
  });
  it('ignores attached cover art for audio and accepts images', () => {
    const cover = { codec_type: 'video', width: 500, height: 500, disposition: { attached_pic: 1 } };
    const r = interpretProbe({ streams: [cover, audio], format: { duration: '3' } }, MediaType.AUDIO, 100);
    expect(r.metadata.width).toBeUndefined();
    const img = interpretProbe({ streams: [{ codec_type: 'video', codec_name: 'png', width: 640, height: 480 }], format: {} }, MediaType.IMAGE, 100);
    expect(img.metadata).toMatchObject({ width: 640, height: 480 });
    expect(img.metadata.duration).toBeUndefined();
  });
  it('rejects a non-image declared as image', () => {
    expect(() => interpretProbe({ streams: [audio], format: {} }, MediaType.IMAGE, 100)).toThrow(MediaValidationError);
  });
  it('aspectRatio reduces', () => expect(aspectRatio(1080, 1920)).toBe('9:16'));
});

describe('PeakAccumulator', () => {
  const pcm = (values: number[]) => {
    const b = Buffer.alloc(values.length * 2);
    values.forEach((v, i) => b.writeInt16LE(v, i * 2));
    return b;
  };
  it('computes per-bucket peaks, normalised', () => {
    const acc = new PeakAccumulator(4, 8);
    acc.push(pcm([100, -200, 1000, 0, -4000, 10, 0, 2000]));
    expect(acc.result()).toEqual([0.05, 0.25, 1, 0.5]);
  });
  it('handles chunks split mid-sample', () => {
    const whole = pcm([100, -200, 1000, 0, -4000, 10, 0, 2000]);
    const acc = new PeakAccumulator(4, 8);
    acc.push(whole.subarray(0, 5));
    acc.push(whole.subarray(5));
    expect(acc.result()).toEqual([0.05, 0.25, 1, 0.5]);
    expect(acc.samplesSeen).toBe(8);
  });
  it('returns zeros for silence', () => {
    const acc = new PeakAccumulator(3, 6);
    acc.push(pcm([0, 0, 0, 0, 0, 0]));
    expect(acc.result()).toEqual([0, 0, 0]);
  });
  it('bucketCount is clamped', () => {
    expect(bucketCount(1)).toBe(100);
    expect(bucketCount(60)).toBe(600);
    expect(bucketCount(99999)).toBe(2000);
  });
});

describe('upload validation', () => {
  it('accepts allowed type/ext pairs', () => {
    expect(validateUpload('clip.MP4', 'video/mp4')).toEqual({ ok: true, ext: 'mp4', type: MediaType.VIDEO });
    expect(validateUpload('a.wav', 'audio/x-wav')).toMatchObject({ ok: true, type: MediaType.AUDIO });
  });
  it('rejects disallowed extension, mismatched MIME, and no extension', () => {
    expect(validateUpload('x.exe', 'application/octet-stream').ok).toBe(false);
    expect(validateUpload('x.mp4', 'image/png').ok).toBe(false);
    expect(validateUpload('noext', 'video/mp4').ok).toBe(false);
    expect(validateUpload('constructor', 'video/mp4').ok).toBe(false);
    expect(validateUpload('x.mkv', 'video/x-matroska').ok).toBe(false);
  });
  it('sanitizes names', () => {
    expect(sanitizeFilename('../../etc/pass:wd.mp4')).toBe('passwd.mp4');
    expect(sanitizeFilename('..\\..\\evil.png')).toBe('evil.png');
    expect(sanitizeFilename('')).toBe('untitled');
  });
});

describe('misc', () => {
  it('thumbnail timestamp is min(1, duration/2)', () => {
    expect(thumbnailTimestamp(10)).toBe(1);
    expect(thumbnailTimestamp(1)).toBe(0.5);
  });
  it('resolveInsideRoot blocks traversal', () => {
    expect(() => resolveInsideRoot('/data/storage', '../etc/passwd')).toThrow();
    expect(resolveInsideRoot('/data/storage', 'uploads/a.mp4')).toBe('/data/storage/uploads/a.mp4');
  });
});
