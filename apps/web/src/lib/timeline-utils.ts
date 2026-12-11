import type { Clip, Timeline, Track, TrackType } from '@ai-video-studio/video-schema';

export interface ClipLocation {
  clip: Clip;
  track: Track;
}

export function findClip(timeline: Timeline, clipId: string): ClipLocation | null {
  for (const track of timeline.tracks) {
    const clip = track.clips.find((c) => c.id === clipId);
    if (clip) return { clip, track };
  }
  return null;
}

export function clipEnd(clip: Clip): number {
  return clip.start + clip.duration;
}

/** End of the last clip across every track (0 for an empty timeline). */
export function getContentEnd(timeline: Timeline): number {
  let end = 0;
  for (const track of timeline.tracks) {
    for (const clip of track.clips) end = Math.max(end, clipEnd(clip));
  }
  return end;
}

/** Duration the project actually has: the content end, or the nominal duration for an empty timeline. */
export function getContentDuration(timeline: Timeline): number {
  const end = getContentEnd(timeline);
  return end > 0 ? end : timeline.duration || 0;
}

/** End of the last clip on tracks that take part in preview playback (visible tracks); 0 if there is nothing to play. */
export function getPlayableDuration(timeline: Timeline): number {
  let end = 0;
  for (const track of timeline.tracks) {
    if (!track.isVisible) continue;
    for (const clip of track.clips) end = Math.max(end, clipEnd(clip));
  }
  return end;
}

/** The track type a clip of the given type belongs on. */
export function trackTypeForClip(clipType: Clip['type']): TrackType {
  if (clipType === 'audio') return 'audio';
  if (clipType === 'text') return 'text';
  return 'video';
}

export function isTrackCompatible(track: Track, clip: Clip): boolean {
  return track.type === trackTypeForClip(clip.type);
}

/** True when [start, start+duration) overlaps any clip on the track (ignoring `ignoreClipId`). */
export function overlapsTrack(track: Track, start: number, duration: number, ignoreClipId?: string): boolean {
  const end = start + duration;
  return track.clips.some((c) => c.id !== ignoreClipId && start < clipEnd(c) - 1e-6 && end > c.start + 1e-6);
}

/** Earliest start >= desiredStart where a clip of `duration` fits on the track without overlapping. */
export function findFreeStart(track: Track, desiredStart: number, duration: number, ignoreClipId?: string): number {
  let start = Math.max(0, desiredStart);
  const clips = [...track.clips].filter((c) => c.id !== ignoreClipId).sort((a, b) => a.start - b.start);
  for (const c of clips) {
    if (start < clipEnd(c) - 1e-6 && start + duration > c.start + 1e-6) {
      start = clipEnd(c);
    }
  }
  return start;
}

/** Points clips can snap to: timeline start, playhead, and every other clip edge. */
export function collectSnapPoints(timeline: Timeline, playhead: number, excludeClipId?: string): number[] {
  const points = [0, playhead];
  for (const track of timeline.tracks) {
    for (const clip of track.clips) {
      if (clip.id === excludeClipId) continue;
      points.push(clip.start, clipEnd(clip));
    }
  }
  return points;
}

/** Returns the snap point within `threshold` seconds of `time`, or `time` unchanged. */
export function snapTime(time: number, points: number[], threshold: number): number {
  let best = time;
  let bestDist = threshold;
  for (const p of points) {
    const d = Math.abs(p - time);
    if (d <= bestDist) {
      best = p;
      bestDist = d;
    }
  }
  return best;
}

/**
 * Snaps either edge of a clip (start or end) to the nearest snap point.
 * Returns the adjusted start so the clip keeps its duration.
 */
export function snapClipStart(start: number, duration: number, points: number[], threshold: number): number {
  const snappedStart = snapTime(start, points, threshold);
  if (snappedStart !== start) return snappedStart;
  const snappedEnd = snapTime(start + duration, points, threshold);
  return snappedEnd !== start + duration ? snappedEnd - duration : start;
}

/** Largest duration a clip may have given its source: media clips cannot play past their source end. */
export function maxClipDuration(clip: Clip, sourceStart: number): number {
  if (clip.type === 'text' || clip.type === 'image' || !clip.sourceDuration) return Number.POSITIVE_INFINITY;
  const speed = clip.audio?.speed || 1;
  return Math.max(0.05, (clip.sourceDuration - sourceStart) / speed);
}

/** Round to centiseconds to keep float noise out of the model. */
export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
