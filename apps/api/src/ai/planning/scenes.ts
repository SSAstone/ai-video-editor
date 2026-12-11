import { v4 as uuidv4 } from 'uuid';
import type { Clip, SerializedCommand, Timeline } from '@ai-video-studio/video-schema';
import { clipSourceRange, q, sourceToTimeline } from './time-mapping';

/** Parses `pts_time:12.34` entries from ffmpeg `select='gt(scene,X)',showinfo` stderr. */
export function parseSceneTimes(stderr: string): number[] {
  const times: number[] = [];
  for (const line of stderr.split(/\r?\n/)) {
    if (!line.includes('showinfo')) continue;
    const m = line.match(/pts_time:\s*(-?\d+(?:\.\d+)?)/);
    if (m) {
      const t = Number(m[1]);
      if (Number.isFinite(t) && t > 0) times.push(t);
    }
  }
  return [...new Set(times)].sort((a, b) => a - b);
}

export interface ScenePlanOptions {
  clipIds?: string[];
  /** scene boundaries closer than this to a clip edge or each other are ignored */
  minSegmentSeconds?: number;
  maxSplitsPerClip?: number;
  newId?: () => string;
}

export function eligibleSceneClips(timeline: Timeline, clipIds?: string[]): Clip[] {
  const out: Clip[] = [];
  for (const track of timeline.tracks) {
    if (track.isLocked || track.type !== 'video') continue;
    for (const clip of track.clips) {
      if (clip.type === 'video' && clip.mediaId) {
        if (!clipIds || clipIds.length === 0 || clipIds.includes(clip.id)) out.push(clip);
      }
    }
  }
  return out;
}

export function buildSceneSplitCommands(
  timeline: Timeline,
  scenesByMedia: Map<string, number[]>,
  options: ScenePlanOptions = {}
): { commands: SerializedCommand[]; affectedClipIds: string[]; splitCount: number } {
  const fps = timeline.fps || 30;
  const minSeg = options.minSegmentSeconds ?? 1;
  const maxSplits = options.maxSplitsPerClip ?? 100;
  const newId = options.newId ?? uuidv4;
  const commands: SerializedCommand[] = [];
  const affected: string[] = [];
  let splitCount = 0;

  for (const clip of eligibleSceneClips(timeline, options.clipIds)) {
    const scenes = clip.mediaId ? scenesByMedia.get(clip.mediaId) : undefined;
    if (!scenes?.length) continue;
    const range = clipSourceRange(clip);
    const end = clip.start + clip.duration;

    const points: number[] = [];
    let previous = clip.start;
    for (const s of scenes) {
      if (s <= range.start || s >= range.end) continue;
      const t = q(sourceToTimeline(clip, s), fps);
      if (t - previous < minSeg || end - t < minSeg) continue;
      points.push(t);
      previous = t;
      if (points.length >= maxSplits) break;
    }
    if (points.length === 0) continue;

    // After each split the remainder lives in the newly created clip, so chain on its id.
    let current = clip.id;
    affected.push(clip.id);
    for (const t of points) {
      const next = newId();
      commands.push({ type: 'SPLIT_CLIP', payload: { clipId: current, splitTime: t, newClipId: next } });
      affected.push(next);
      current = next;
      splitCount++;
    }
  }
  return { commands, affectedClipIds: affected, splitCount };
}
