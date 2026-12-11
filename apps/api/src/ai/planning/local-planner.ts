import { v4 as uuidv4 } from 'uuid';
import type { Clip, SerializedCommand, Timeline, Track } from '@ai-video-studio/video-schema';
import type { AnalysisRequest, PlanInput, RawProviderPlan } from '../ai.types';
import { contentEnd } from './validate-plan';
import { clipSpeed, q } from './time-mapping';
import { ensureTextTrack, makeTextClip } from './text-clip';

/**
 * Deterministic, rule-based planner. It is NOT a language model: it understands a small, fixed set
 * of phrasings and answers everything else with an explicit "unsupported" plan (zero commands).
 */

export const LOCAL_CAPABILITIES = [
  'add a title/text with quoted content, e.g. Add a title "Welcome" for 5 seconds',
  'speed up / slow down clips, e.g. Speed up the video 2x, Slow down by 50%',
  'trim the start/end, e.g. Trim the first 3 seconds, Cut 2 seconds from the end',
  'remove silence (real audio analysis)',
  'detect scenes and split at scene changes (real video analysis)',
];

export function unsupported(reason: string): RawProviderPlan {
  return {
    explanation: `${reason} Supported requests: ${LOCAL_CAPABILITIES.join('; ')}.`,
    commands: [],
    analyses: [],
  };
}

function extractQuoted(prompt: string): { text?: string; rest: string } {
  const patterns = [/["“”]([^"“”]{1,200})["“”]/, /(?<![A-Za-z0-9])['‘]([^'‘’]{1,200})['’](?![A-Za-z0-9])/];
  for (const re of patterns) {
    const m = prompt.match(re);
    if (m) return { text: m[1].trim(), rest: prompt.replace(m[0], ' ') };
  }
  return { rest: prompt };
}

const NUM = String.raw`(\d+(?:\.\d+)?)`;

function parseSeconds(text: string): number | undefined {
  const m = text.match(new RegExp(`${NUM}\\s*(?:seconds?|secs?|s)\\b`));
  return m ? Number(m[1]) : undefined;
}

function parseSpeedFactor(text: string): number | undefined | 'invalid' {
  const slow = /\b(slow|slower|slow-?mo|slow motion)\b/.test(text);
  if (/\bdouble\b/.test(text)) return slow ? 0.5 : 2;
  if (/\bhalf\b/.test(text)) return slow ? 0.5 : 2;
  const x = text.match(new RegExp(`${NUM}\\s*x\\b`));
  const pct = text.match(new RegExp(`${NUM}\\s*%`));
  let n: number | undefined;
  if (x) n = Number(x[1]);
  else if (pct) n = slow ? 1 - Number(pct[1]) / 100 : 1 + Number(pct[1]) / 100;
  if (n === undefined) return undefined;
  if (!(n > 0)) return 'invalid';
  if (slow) return n < 1 ? n : 1 / n;
  return n < 1 ? 'invalid' : n;
}

function videoTrackClips(timeline: Timeline, selected: string[]): { track: Track; clips: Clip[] } | null {
  if (selected.length > 0) {
    for (const track of timeline.tracks) {
      const clips = track.clips.filter((c) => selected.includes(c.id));
      if (clips.length > 0) return { track, clips: clips.sort((a, b) => a.start - b.start) };
    }
    return null;
  }
  const track = timeline.tracks.find((t) => t.type === 'video' && t.clips.length > 0 && !t.isLocked);
  return track ? { track, clips: [...track.clips].sort((a, b) => a.start - b.start) } : null;
}

function rippleMoves(track: Track, after: Clip, delta: number, fps: number, skip: Set<string> = new Set()): SerializedCommand[] {
  const out: SerializedCommand[] = [];
  if (delta === 0) return out;
  for (const c of [...track.clips].sort((a, b) => a.start - b.start)) {
    if (c.start < after.start + after.duration - 1e-6 || c.id === after.id || skip.has(c.id)) continue;
    out.push({
      type: 'MOVE_CLIP',
      payload: { clipId: c.id, targetTrackId: track.id, newStart: Math.max(0, q(c.start + delta, fps)) },
    });
  }
  return out;
}

export function planLocally(input: PlanInput, newId: () => string = uuidv4): RawProviderPlan {
  const { timeline } = input;
  const fps = timeline.fps || 30;
  const { text: quoted, rest } = extractQuoted(input.prompt);
  const p = rest.toLowerCase();

  const wantsSilence = /\b(silence|silent|dead air|pauses?|quiet (?:parts?|sections?))\b/.test(p);
  const wantsScenes = /\b(scenes?|shot changes?|scene changes?|scene cuts?)\b/.test(p);
  const wantsSpeed = /\b(speed|faster|fast|slow|slower|slow-?mo|slow motion|double speed|half speed)\b|\b\d+(?:\.\d+)?\s*x\b/.test(p);
  const trimMatch = /\b(trim|cut|chop|shorten|remove|delete)\b/.test(p) && /\b(start|beginning|begin|front|first|end|last|tail|outro|intro)\b/.test(p) && parseSeconds(p) !== undefined;
  const wantsTrim = trimMatch && !wantsSilence && !wantsScenes;
  const wantsText = quoted !== undefined && /\b(title|text|caption|heading|headline|lower third|label|overlay)\b/.test(p);
  const wantsSubtitles = /\b(subtitles?|transcribe|transcript|captions?)\b/.test(p) && !wantsText;
  const wantsResize = /\b(resize|aspect ratio|9:16|16:9|1:1|vertical|portrait|square)\b/.test(p);

  if (wantsSubtitles) {
    return unsupported(
      'Automatic subtitles are generated from real speech recognition through POST /api/ai/projects/:projectId/subtitles (needs AI_PROVIDER=openai), not through free-text plans.'
    );
  }
  if (wantsResize) {
    return unsupported('Changing the aspect ratio is not supported by AI plans yet; use the project settings.');
  }

  const modifiers = [wantsSilence, wantsScenes, wantsSpeed, wantsTrim].filter(Boolean).length;
  if (modifiers > 1) {
    return unsupported('Please ask for one clip-changing edit at a time (silence removal, scene splitting, speed or trimming).');
  }
  if (modifiers === 0 && !wantsText) {
    return unsupported(
      quoted !== undefined
        ? 'Tell me what to do with the quoted text (for example: add it as a title).'
        : 'I could not map that request to a supported edit.'
    );
  }

  const commands: SerializedCommand[] = [];
  const analyses: AnalysisRequest[] = [];
  const explanation: string[] = [];

  if (wantsText && quoted) {
    const atEnd = /\b(at the end|outro|end of the video)\b/.test(p);
    const duration = q(Math.min(parseSeconds(p) ?? 4, 3600), fps) || 4;
    const track = ensureTextTrack(timeline, 'Titles', newId, true);
    if ('error' in track) return unsupported(track.error);
    if (track.command) commands.push(track.command);
    const start = atEnd ? q(Math.max(0, contentEnd(timeline) - duration), fps) : 0;
    commands.push({
      type: 'ADD_CLIP',
      payload: {
        trackId: track.trackId,
        clip: makeTextClip({ trackId: track.trackId, text: quoted, start, duration, style: 'title', timeline, id: newId() }),
      },
    });
    explanation.push(`Add the text "${quoted}" ${atEnd ? 'at the end' : 'at the start'} for ${duration}s.`);
  }

  if (wantsSilence) {
    const db = p.match(/(-?\d+(?:\.\d+)?)\s*db/);
    const minLen = p.match(new RegExp(`(?:longer than|over|at least|more than)\\s*${NUM}\\s*(?:s|sec|secs|seconds)`));
    analyses.push({
      type: 'remove_silence',
      thresholdDb: db ? -Math.abs(Number(db[1])) : undefined,
      minSilenceSeconds: minLen ? Number(minLen[1]) : undefined,
    });
    explanation.push('Remove silent sections found by audio analysis and close the gaps.');
  }

  if (wantsScenes) {
    analyses.push({ type: 'split_scenes' });
    explanation.push('Split video clips at scene changes found by video analysis.');
  }

  if (wantsSpeed) {
    const factor = parseSpeedFactor(p);
    if (factor === 'invalid') return unsupported('That speed factor is not valid.');
    const slow = /\b(slow|slower|slow-?mo|slow motion)\b/.test(p);
    const f = factor ?? (slow ? 0.5 : 1.5);
    const target = videoTrackClips(timeline, input.selectedClipIds);
    if (!target) return unsupported('There is no video clip to change the speed of.');
    const targetIds = new Set(target.clips.map((c) => c.id));
    const ordered = [...target.track.clips].sort((a, b) => a.start - b.start);
    let shift = 0;
    for (const clip of ordered) {
      const newStart = Math.max(0, q(clip.start + shift, fps));
      if (targetIds.has(clip.id)) {
        const newSpeed = Math.round(clipSpeed(clip) * f * 1000) / 1000;
        if (newSpeed < 0.1 || newSpeed > 10) {
          return unsupported(`Clip "${clip.name}" would end up at ${newSpeed}x, outside the supported 0.1x-10x range.`);
        }
        const newDuration = q(clip.duration / f, fps);
        commands.push({
          type: 'UPDATE_CLIP',
          payload: {
            clipId: clip.id,
            updates: { start: newStart, duration: newDuration, audio: { speed: newSpeed } as any },
          },
        });
        shift += newDuration - clip.duration;
      } else if (shift !== 0) {
        commands.push({ type: 'MOVE_CLIP', payload: { clipId: clip.id, targetTrackId: target.track.id, newStart } });
      }
    }
    explanation.push(`Change playback speed of ${target.clips.length} clip(s) by ${Math.round(f * 100) / 100}x and ripple the following clips.`);
  }

  if (wantsTrim) {
    const seconds = parseSeconds(p)!;
    const fromEnd = /\b(end|last|tail|outro)\b/.test(p) && !/\b(start|beginning|first|front|intro)\b/.test(p);
    const target = videoTrackClips(timeline, input.selectedClipIds);
    if (!target) return unsupported('There is no video clip to trim.');
    const clip = fromEnd ? target.clips[target.clips.length - 1] : target.clips[0];
    if (seconds >= clip.duration - 0.1) return unsupported(`Clip "${clip.name}" is only ${clip.duration.toFixed(2)}s long; cannot trim ${seconds}s from it.`);
    const speed = clipSpeed(clip);
    const newDuration = q(clip.duration - seconds, fps);
    const removed = clip.duration - newDuration;
    commands.push({
      type: 'TRIM_CLIP',
      payload: {
        clipId: clip.id,
        newStart: clip.start,
        newDuration,
        newSourceStart: fromEnd ? clip.sourceStart : q(clip.sourceStart + removed * speed, fps),
      },
    });
    commands.push(...rippleMoves(target.track, clip, -removed, fps));
    explanation.push(`Trim ${seconds}s from the ${fromEnd ? 'end' : 'start'} of "${clip.name}" and close the gap.`);
  }

  return { explanation: explanation.join(' '), commands, analyses };
}
