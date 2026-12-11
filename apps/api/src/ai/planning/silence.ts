import { v4 as uuidv4 } from 'uuid';
import type { Clip, SerializedCommand, Timeline } from '@ai-video-studio/video-schema';
import { Range, clipSourceRange, clipSpeed, q, subtractRanges } from './time-mapping';

export interface SilenceAnalysis {
  /** Silent ranges in source (media) seconds. */
  ranges: Range[];
  /** Container duration reported by ffmpeg, when known. */
  duration?: number;
  hasAudio: boolean;
}

/**
 * Parses stderr of `ffmpeg -af silencedetect=... -f null -`.
 * A trailing `silence_start` without a matching end means silence runs to end-of-file.
 */
export function parseSilenceDetect(stderr: string): SilenceAnalysis {
  const hasAudio = /Stream #\d+:\d+.*Audio:/.test(stderr);
  const durMatch = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  const duration = durMatch ? Number(durMatch[1]) * 3600 + Number(durMatch[2]) * 60 + Number(durMatch[3]) : undefined;

  const ranges: Range[] = [];
  let openStart: number | null = null;
  for (const line of stderr.split(/\r?\n/)) {
    const s = line.match(/silence_start:\s*(-?\d+(?:\.\d+)?)/);
    if (s) {
      openStart = Math.max(0, Number(s[1]));
      continue;
    }
    const e = line.match(/silence_end:\s*(-?\d+(?:\.\d+)?)/);
    if (e && openStart !== null) {
      ranges.push({ start: openStart, end: Number(e[1]) });
      openStart = null;
    }
  }
  if (openStart !== null && duration !== undefined && duration > openStart) {
    ranges.push({ start: openStart, end: duration });
  }
  return { ranges, duration, hasAudio };
}

export interface SilencePlanOptions {
  /** clips to process; default = every unlocked video/audio clip that references media */
  clipIds?: string[];
  /** seconds of audio kept on each side of a cut so speech isn't clipped */
  padding?: number;
  /** removals shorter than this (after padding) are ignored */
  minRemoval?: number;
  /** kept fragments shorter than this are dropped as well */
  minKeep?: number;
  newId?: () => string;
}

export interface SilencePlanResult {
  commands: SerializedCommand[];
  warnings: string[];
  affectedClipIds: string[];
  removedSeconds: number;
  /** media ids the plan needs analysis for (used by the caller before building) */
}

export function eligibleSilenceClips(timeline: Timeline, clipIds?: string[]): Clip[] {
  const out: Clip[] = [];
  for (const track of timeline.tracks) {
    if (track.isLocked || track.type === 'text') continue;
    for (const clip of track.clips) {
      if ((clip.type === 'video' || clip.type === 'audio') && clip.mediaId) {
        if (!clipIds || clipIds.length === 0 || clipIds.includes(clip.id)) out.push(clip);
      }
    }
  }
  return out;
}

/**
 * Converts silent source ranges into timeline commands that cut the silence out and ripple the
 * remaining clips of the same track left so no gaps are left behind.
 * Only the processed track is rippled; clips on other tracks keep their positions (reported as a warning).
 */
export function buildSilenceRemovalCommands(
  timeline: Timeline,
  silenceByMedia: Map<string, Range[]>,
  options: SilencePlanOptions = {}
): SilencePlanResult {
  const fps = timeline.fps || 30;
  const padding = options.padding ?? 0.1;
  const minRemoval = options.minRemoval ?? 0.25;
  const minKeep = options.minKeep ?? 0.1;
  const newId = options.newId ?? uuidv4;
  const targetIds = new Set(eligibleSilenceClips(timeline, options.clipIds).map((c) => c.id));

  const commands: SerializedCommand[] = [];
  const warnings: string[] = [];
  const affected: string[] = [];
  let removedTotal = 0;
  const otherTracksWithContent = new Set<string>();

  for (const track of timeline.tracks) {
    if (!track.clips.some((c) => targetIds.has(c.id))) continue;
    const ordered = [...track.clips].sort((a, b) => a.start - b.start);
    let shift = 0;

    for (const clip of ordered) {
      const speed = clipSpeed(clip);
      const silences = clip.mediaId ? silenceByMedia.get(clip.mediaId) : undefined;
      const targeted = targetIds.has(clip.id) && silences !== undefined;

      let kept: Range[] = [];
      if (targeted) {
        const removal = silences!
          .map((r) => ({ start: r.start + padding, end: r.end - padding }))
          .filter((r) => r.end - r.start >= minRemoval);
        kept = subtractRanges(clipSourceRange(clip), removal).filter((r) => (r.end - r.start) / speed >= minKeep);
        if (kept.length === 0) {
          warnings.push(`Clip "${clip.name}" is silent for its whole duration; left untouched.`);
          kept = [clipSourceRange(clip)];
        }
      } else {
        kept = [clipSourceRange(clip)];
      }

      // Build quantised segments on the timeline.
      let pos = q(Math.max(0, clip.start - shift), fps);
      const segments = kept.map((r, i) => {
        const isOnlyUntouched = kept.length === 1 && r.start === clip.sourceStart && r.end === clipSourceRange(clip).end;
        const duration = isOnlyUntouched ? clip.duration : q((r.end - r.start) / speed, fps);
        const sourceStart = isOnlyUntouched ? clip.sourceStart : q(r.start, fps);
        const seg = { index: i, start: pos, duration, sourceStart, untouched: isOnlyUntouched };
        pos = q(pos + duration, fps);
        return seg;
      });
      const newTotal = segments.reduce((s, x) => s + x.duration, 0);
      const removedHere = Math.max(0, clip.duration - newTotal);

      if (segments.length === 1) {
        const seg = segments[0];
        if (seg.untouched) {
          if (Math.abs(seg.start - clip.start) > 1e-6) {
            commands.push({
              type: 'MOVE_CLIP',
              payload: { clipId: clip.id, targetTrackId: track.id, newStart: seg.start },
            });
            affected.push(clip.id);
          }
        } else {
          commands.push({
            type: 'TRIM_CLIP',
            payload: { clipId: clip.id, newStart: seg.start, newDuration: seg.duration, newSourceStart: seg.sourceStart },
          });
          affected.push(clip.id);
        }
      } else {
        commands.push({ type: 'REMOVE_CLIP', payload: { clipId: clip.id } });
        segments.forEach((seg, i) => {
          const id = newId();
          const copy: Clip = {
            ...clip,
            id,
            trackId: track.id,
            start: seg.start,
            duration: seg.duration,
            sourceStart: seg.sourceStart,
            name: clip.name,
          };
          if (i > 0) delete copy.transitionIn;
          if (i < segments.length - 1) delete copy.transitionOut;
          commands.push({ type: 'ADD_CLIP', payload: { trackId: track.id, clip: copy } });
          affected.push(id);
        });
      }

      shift += removedHere;
      removedTotal += removedHere;
    }

    if (shift > 0) {
      for (const other of timeline.tracks) {
        if (other.id !== track.id && other.clips.length > 0) otherTracksWithContent.add(other.name);
      }
    }
  }

  if (removedTotal > 0 && otherTracksWithContent.size > 0) {
    warnings.push(
      `Clips on other tracks (${[...otherTracksWithContent].join(', ')}) were not shifted; check their sync after removing silence.`
    );
  }
  return { commands, warnings, affectedClipIds: affected, removedSeconds: removedTotal };
}
