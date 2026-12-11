import { quantizeToFrames } from '@ai-video-studio/timeline-engine';
import type { Clip } from '@ai-video-studio/video-schema';

export interface Range {
  start: number;
  end: number;
}

export const clipSpeed = (clip: Clip): number => clip.audio?.speed || 1;

/** Source (media) time -> timeline time for a clip. */
export function sourceToTimeline(clip: Clip, sourceTime: number): number {
  return clip.start + (sourceTime - clip.sourceStart) / clipSpeed(clip);
}

/** Timeline time -> source (media) time for a clip. */
export function timelineToSource(clip: Clip, timelineTime: number): number {
  return clip.sourceStart + (timelineTime - clip.start) * clipSpeed(clip);
}

/** Media range that a clip actually plays. */
export function clipSourceRange(clip: Clip): Range {
  return { start: clip.sourceStart, end: clip.sourceStart + clip.duration * clipSpeed(clip) };
}

export const clipEnd = (clip: Clip): number => clip.start + clip.duration;

/** Sorts and merges overlapping / touching ranges. */
export function mergeRanges(ranges: Range[], gap = 0): Range[] {
  const sorted = ranges
    .filter((r) => r.end > r.start)
    .map((r) => ({ ...r }))
    .sort((a, b) => a.start - b.start);
  const out: Range[] = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && r.start <= last.end + gap) last.end = Math.max(last.end, r.end);
    else out.push(r);
  }
  return out;
}

/** Complement of `remove` inside `within`. */
export function subtractRanges(within: Range, remove: Range[]): Range[] {
  const merged = mergeRanges(remove);
  const out: Range[] = [];
  let cursor = within.start;
  for (const r of merged) {
    if (r.end <= within.start || r.start >= within.end) continue;
    const s = Math.max(r.start, within.start);
    const e = Math.min(r.end, within.end);
    if (s > cursor) out.push({ start: cursor, end: s });
    cursor = Math.max(cursor, e);
  }
  if (cursor < within.end) out.push({ start: cursor, end: within.end });
  return out;
}

export const q = (seconds: number, fps: number) => quantizeToFrames(seconds, fps);
