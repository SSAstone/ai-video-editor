import type { Clip, Timeline, Track } from '@ai-video-studio/video-schema';
import { quantizeToFrames } from '@ai-video-studio/timeline-engine';
import {
  clipEnd,
  collectSnapPoints,
  maxClipDuration,
  overlapsTrack,
  snapClipStart,
  snapTime,
} from './timeline-utils';

export const MIN_CLIP_DURATION = 0.1;
/** Snap distance in screen pixels, converted to seconds with the current zoom. */
export const SNAP_PIXELS = 8;

export interface MoveResult {
  start: number;
  trackId: string;
}

/**
 * Where a dragged clip lands. Snaps to edges / playhead / frame grid and refuses positions that would
 * overlap another clip (the previous valid position is kept).
 */
export function computeMove(params: {
  timeline: Timeline;
  clip: Clip;
  originTrackId: string;
  targetTrack: Track | null;
  rawStart: number;
  playhead: number;
  zoom: number;
  snapEnabled: boolean;
  fallback: MoveResult;
}): MoveResult {
  const { timeline, clip, originTrackId, targetTrack, rawStart, playhead, zoom, snapEnabled, fallback } = params;
  const track = targetTrack ?? timeline.tracks.find((t) => t.id === originTrackId);
  if (!track) return fallback;

  let start = Math.max(0, rawStart);
  if (snapEnabled) {
    const points = collectSnapPoints(timeline, playhead, clip.id);
    start = snapClipStart(start, clip.duration, points, SNAP_PIXELS / zoom);
  }
  start = Math.max(0, quantizeToFrames(start, timeline.fps || 30));

  if (overlapsTrack(track, start, clip.duration, clip.id)) return fallback;
  return { start, trackId: track.id };
}

export interface TrimResult {
  start: number;
  duration: number;
  sourceStart: number;
}

function neighbours(track: Track, clip: Clip) {
  let prevEnd = 0;
  let nextStart = Number.POSITIVE_INFINITY;
  for (const other of track.clips) {
    if (other.id === clip.id) continue;
    if (clipEnd(other) <= clip.start + 1e-6) prevEnd = Math.max(prevEnd, clipEnd(other));
    else if (other.start >= clipEnd(clip) - 1e-6) nextStart = Math.min(nextStart, other.start);
  }
  return { prevEnd, nextStart };
}

/** Trim the in-point: start moves, duration shrinks/grows, source offset follows (scaled by playback speed). */
export function computeTrimLeft(params: {
  timeline: Timeline;
  track: Track;
  clip: Clip;
  deltaSeconds: number;
  playhead: number;
  zoom: number;
  snapEnabled: boolean;
}): TrimResult {
  const { timeline, track, clip, deltaSeconds, playhead, zoom, snapEnabled } = params;
  const speed = clip.audio?.speed || 1;
  const isMedia = clip.type === 'video' || clip.type === 'audio';
  const { prevEnd } = neighbours(track, clip);
  const end = clipEnd(clip);

  let minStart = prevEnd;
  // cannot reveal material before the start of the source file
  if (isMedia) minStart = Math.max(minStart, clip.start - clip.sourceStart / speed);
  const maxStart = end - MIN_CLIP_DURATION;

  let newStart = clip.start + deltaSeconds;
  if (snapEnabled) {
    newStart = snapTime(newStart, collectSnapPoints(timeline, playhead, clip.id), SNAP_PIXELS / zoom);
  }
  newStart = quantizeToFrames(Math.min(Math.max(newStart, minStart), maxStart), timeline.fps || 30);
  newStart = Math.min(Math.max(newStart, minStart), maxStart);

  const consumed = newStart - clip.start;
  return {
    start: newStart,
    duration: end - newStart,
    sourceStart: isMedia ? Math.max(0, clip.sourceStart + consumed * speed) : clip.sourceStart,
  };
}

/** Trim the out-point: only the duration changes (bounded by the source length and the next clip). */
export function computeTrimRight(params: {
  timeline: Timeline;
  track: Track;
  clip: Clip;
  deltaSeconds: number;
  playhead: number;
  zoom: number;
  snapEnabled: boolean;
}): TrimResult {
  const { timeline, track, clip, deltaSeconds, playhead, zoom, snapEnabled } = params;
  const { nextStart } = neighbours(track, clip);
  const maxDuration = Math.min(maxClipDuration(clip, clip.sourceStart), nextStart - clip.start);

  let newEnd = clipEnd(clip) + deltaSeconds;
  if (snapEnabled) {
    newEnd = snapTime(newEnd, collectSnapPoints(timeline, playhead, clip.id), SNAP_PIXELS / zoom);
  }
  let duration = quantizeToFrames(newEnd - clip.start, timeline.fps || 30);
  duration = Math.min(Math.max(duration, MIN_CLIP_DURATION), Math.max(maxDuration, MIN_CLIP_DURATION));
  return { start: clip.start, duration, sourceStart: clip.sourceStart };
}
