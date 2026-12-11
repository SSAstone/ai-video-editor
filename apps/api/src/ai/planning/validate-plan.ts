import { v4 as uuidv4 } from 'uuid';
import {
  Clip,
  SerializedCommand,
  SerializedCommandSchema,
  Timeline,
  TimelineSchema,
  Track,
} from '@ai-video-studio/video-schema';
import { createCommandFromJSON } from '@ai-video-studio/timeline-engine';
import type { MediaSummary } from '../ai.types';
import { clipSpeed } from './time-mapping';

export const MAX_PLAN_COMMANDS = 2000;
export const MAX_TIMELINE_SECONDS = 4 * 60 * 60;
export const MAX_TRACKS = 20;
const SOURCE_TOLERANCE = 0.25;

export interface PlanIssue {
  index: number;
  message: string;
}

export class PlanValidationError extends Error {
  constructor(public readonly issues: PlanIssue[]) {
    super(
      `AI plan rejected: ${issues
        .slice(0, 5)
        .map((i) => (i.index >= 0 ? `command #${i.index + 1}: ${i.message}` : i.message))
        .join('; ')}${issues.length > 5 ? ` (+${issues.length - 5} more)` : ''}`
    );
  }
}

export interface ValidateOptions {
  /** Workspace media the plan may reference. */
  media: Map<string, MediaSummary & { url?: string }>;
  /**
   * true  -> model-supplied ids for NEW entities are discarded and replaced by server uuids (LLM output).
   * false -> ids are kept as-is (re-validating a stored, already sanitised plan).
   */
  remapIds: boolean;
}

export interface ValidatedPlan {
  commands: SerializedCommand[];
  /** timeline after dry-running every command (duration adjusted) */
  timeline: Timeline;
  durationDelta: number;
  affectedClipIds: string[];
  changes: string[];
}

const isObj = (v: unknown): v is Record<string, any> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function contentEnd(timeline: Timeline): number {
  let max = 0;
  for (const t of timeline.tracks) for (const c of t.clips) max = Math.max(max, c.start + c.duration);
  return max;
}

/**
 * The timeline `duration` is a minimum; follow the content when it used to match it
 * (so removing silence shortens the project), otherwise never cut below the user's setting.
 */
export function adjustDuration(before: Timeline, after: Timeline): number {
  const oldEnd = contentEnd(before);
  const newEnd = contentEnd(after);
  const followsContent = before.duration <= oldEnd + 0.1;
  const next = followsContent ? newEnd : Math.max(before.duration, newEnd);
  return Math.max(0.1, Math.round(next * 1000) / 1000);
}

function findClip(tl: Timeline, id: string): { clip: Clip; track: Track } | null {
  for (const track of tl.tracks) {
    const clip = track.clips.find((c) => c.id === id);
    if (clip) return { clip, track };
  }
  return null;
}

function trackAccepts(track: Track, clipType: Clip['type']): boolean {
  if (clipType === 'text') return track.type === 'text';
  if (clipType === 'audio') return track.type === 'audio';
  return track.type === 'video';
}

/** Rewrites model-chosen ids of NEW entities to server uuids and resolves later references. */
function remapCommand(raw: unknown, idMap: Map<string, string>): unknown {
  if (!isObj(raw) || !isObj(raw.payload)) return raw;
  const payload: Record<string, any> = { ...raw.payload };
  const ref = (v: unknown) => (typeof v === 'string' && idMap.has(v) ? idMap.get(v)! : v);
  const fresh = (original: unknown) => {
    const id = uuidv4();
    if (typeof original === 'string') idMap.set(original, id);
    return id;
  };

  switch (raw.type) {
    case 'ADD_CLIP': {
      payload.trackId = ref(payload.trackId);
      if (isObj(payload.clip)) {
        payload.clip = { ...payload.clip, id: fresh(payload.clip.id), trackId: payload.trackId };
      }
      break;
    }
    case 'ADD_TRACK': {
      if (isObj(payload.track)) payload.track = { ...payload.track, id: fresh(payload.track.id), clips: [] };
      break;
    }
    case 'SPLIT_CLIP':
      payload.clipId = ref(payload.clipId);
      payload.newClipId = fresh(payload.newClipId);
      break;
    case 'MOVE_CLIP':
      payload.clipId = ref(payload.clipId);
      payload.targetTrackId = ref(payload.targetTrackId);
      break;
    case 'REMOVE_TRACK':
      payload.trackId = ref(payload.trackId);
      break;
    default:
      if ('clipId' in payload) payload.clipId = ref(payload.clipId);
  }
  return { ...raw, payload };
}

/** Zod fills schema defaults into nested objects; only keep the keys the author actually sent. */
function pruneUpdates(parsed: Record<string, any>, raw: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const key of Object.keys(raw)) {
    if (!(key in parsed)) continue;
    if (['audio', 'transform', 'text'].includes(key) && isObj(parsed[key]) && isObj(raw[key])) {
      out[key] = {};
      for (const k of Object.keys(raw[key])) if (k in parsed[key]) out[key][k] = parsed[key][k];
    } else {
      out[key] = parsed[key];
    }
  }
  return out;
}

const FORBIDDEN_UPDATE_KEYS = ['id', 'trackId', 'type', 'mediaId', 'mediaUrl', 'sourceDuration'];

function checkClip(clip: Clip, media: ValidateOptions['media'], push: (m: string) => void) {
  if (!(clip.start >= 0)) push(`clip "${clip.name}" starts before 0s`);
  if (!(clip.duration >= 0.01)) push(`clip "${clip.name}" has no duration`);
  if (clip.start + clip.duration > MAX_TIMELINE_SECONDS) push(`clip "${clip.name}" extends beyond the maximum timeline length`);
  if (clip.type !== 'text') {
    if (!clip.mediaId) return push(`clip "${clip.name}" (${clip.type}) has no mediaId`);
    const m = media.get(clip.mediaId);
    if (!m) return push(`clip "${clip.name}" references unknown media ${clip.mediaId}`);
    const wanted: Record<string, string[]> = { video: ['VIDEO'], image: ['IMAGE'], audio: ['AUDIO', 'VIDEO'] };
    if (!wanted[clip.type].includes(String(m.type).toUpperCase())) {
      push(`clip "${clip.name}" is ${clip.type} but media "${m.name}" is ${m.type}`);
    }
    const sourceLen = m.duration ?? clip.sourceDuration;
    if (clip.type !== 'image' && sourceLen && clip.sourceStart + clip.duration * clipSpeed(clip) > sourceLen + SOURCE_TOLERANCE) {
      push(`clip "${clip.name}" reads past the end of its source media (${sourceLen.toFixed(2)}s)`);
    }
  } else if (!clip.text?.content?.trim()) {
    push(`text clip "${clip.name}" has no content`);
  }
}

/**
 * Validates an UNTRUSTED list of commands against the real timeline.
 * 1. shape: SerializedCommandSchema (zod)  2. ids: new ids are server generated, referenced ids must exist
 * 3. semantics: tracks unlocked / type-compatible, times in bounds, media known
 * 4. dry-run every command with the timeline-engine on a copy and verify it really changed something.
 */
export function validateAndDryRun(rawCommands: unknown, original: Timeline, options: ValidateOptions): ValidatedPlan {
  const issues: PlanIssue[] = [];
  if (!Array.isArray(rawCommands)) throw new PlanValidationError([{ index: -1, message: 'commands must be an array' }]);
  if (rawCommands.length > MAX_PLAN_COMMANDS) {
    throw new PlanValidationError([{ index: -1, message: `plan has ${rawCommands.length} commands (max ${MAX_PLAN_COMMANDS})` }]);
  }

  const idMap = new Map<string, string>();
  const accepted: SerializedCommand[] = [];
  const changes: string[] = [];
  const affected = new Set<string>();
  let tl: Timeline = structuredClone(original);

  rawCommands.forEach((rawCmd, index) => {
    const problems: string[] = [];
    const fail = (m: string) => problems.push(m);

    const prepared = options.remapIds ? remapCommand(rawCmd, idMap) : rawCmd;
    const parsed = SerializedCommandSchema.safeParse(prepared);
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      issues.push({ index, message: `invalid command shape (${first.path.join('.')}: ${first.message})` });
      return;
    }
    const cmd: SerializedCommand = parsed.data;

    switch (cmd.type) {
      case 'ADD_CLIP': {
        const track = tl.tracks.find((t) => t.id === cmd.payload.trackId);
        const clip = { ...cmd.payload.clip, trackId: cmd.payload.trackId } as Clip;
        cmd.payload.clip = clip;
        if (!track) fail(`track ${cmd.payload.trackId} does not exist`);
        else {
          if (track.isLocked) fail(`track "${track.name}" is locked`);
          if (!trackAccepts(track, clip.type)) fail(`a ${clip.type} clip cannot go on a ${track.type} track`);
        }
        if (findClip(tl, clip.id)) fail('clip id already exists');
        if (clip.mediaId) {
          const m = options.media.get(clip.mediaId);
          if (m?.url) clip.mediaUrl = m.url;
          else delete clip.mediaUrl;
        } else delete clip.mediaUrl;
        break;
      }
      case 'REMOVE_CLIP': {
        const f = findClip(tl, cmd.payload.clipId);
        if (!f) fail(`clip ${cmd.payload.clipId} does not exist`);
        else if (f.track.isLocked) fail(`track "${f.track.name}" is locked`);
        break;
      }
      case 'MOVE_CLIP': {
        const f = findClip(tl, cmd.payload.clipId);
        const target = tl.tracks.find((t) => t.id === cmd.payload.targetTrackId);
        if (!f) fail(`clip ${cmd.payload.clipId} does not exist`);
        else if (f.track.isLocked) fail(`track "${f.track.name}" is locked`);
        if (!target) fail(`target track ${cmd.payload.targetTrackId} does not exist`);
        else {
          if (target.isLocked) fail(`track "${target.name}" is locked`);
          if (f && !trackAccepts(target, f.clip.type)) fail(`a ${f.clip.type} clip cannot go on a ${target.type} track`);
        }
        break;
      }
      case 'TRIM_CLIP': {
        const f = findClip(tl, cmd.payload.clipId);
        if (!f) fail(`clip ${cmd.payload.clipId} does not exist`);
        else if (f.track.isLocked) fail(`track "${f.track.name}" is locked`);
        break;
      }
      case 'SPLIT_CLIP': {
        const f = findClip(tl, cmd.payload.clipId);
        if (!f) fail(`clip ${cmd.payload.clipId} does not exist`);
        else {
          if (f.track.isLocked) fail(`track "${f.track.name}" is locked`);
          const s = cmd.payload.splitTime;
          if (s <= f.clip.start + 0.05 || s >= f.clip.start + f.clip.duration - 0.05) {
            fail(`split time ${s}s is not inside clip "${f.clip.name}"`);
          }
        }
        if (findClip(tl, cmd.payload.newClipId)) fail('newClipId already exists');
        break;
      }
      case 'UPDATE_CLIP': {
        const f = findClip(tl, cmd.payload.clipId);
        if (!f) fail(`clip ${cmd.payload.clipId} does not exist`);
        else if (f.track.isLocked) fail(`track "${f.track.name}" is locked`);
        const rawUpdates = isObj(prepared) && isObj((prepared as any).payload) ? (prepared as any).payload.updates : undefined;
        if (!isObj(rawUpdates) || Object.keys(rawUpdates).length === 0) fail('updates is empty');
        else {
          const forbidden = Object.keys(rawUpdates).filter((k) => FORBIDDEN_UPDATE_KEYS.includes(k));
          if (forbidden.length) fail(`updating ${forbidden.join(', ')} is not allowed`);
          cmd.payload.updates = pruneUpdates(cmd.payload.updates as Record<string, any>, rawUpdates) as any;
        }
        break;
      }
      case 'ADD_TRACK': {
        if (tl.tracks.length >= MAX_TRACKS) fail(`timeline already has ${MAX_TRACKS} tracks`);
        cmd.payload.track = { ...cmd.payload.track, clips: [], isLocked: false } as Track;
        if (tl.tracks.some((t) => t.id === cmd.payload.track.id)) fail('track id already exists');
        break;
      }
      case 'REMOVE_TRACK': {
        const t = tl.tracks.find((x) => x.id === cmd.payload.trackId);
        if (!t) fail(`track ${cmd.payload.trackId} does not exist`);
        else {
          if (t.isLocked) fail(`track "${t.name}" is locked`);
          if (t.clips.length > 0) fail(`track "${t.name}" still has clips; AI plans may only remove empty tracks`);
        }
        break;
      }
    }

    if (problems.length === 0) {
      // Dry-run on the working copy; the engine silently ignores impossible commands, so verify the effect.
      let next: Timeline | null = null;
      try {
        next = createCommandFromJSON(cmd).execute(tl);
      } catch (err) {
        fail(`engine rejected the command: ${(err as Error).message}`);
      }
      if (next) {
        if (next === tl) fail('command had no effect');
        else {
          const touched = touchedClipIds(cmd);
          const check = (m: string) => problems.push(m);
          for (const id of touched) {
            const f = findClip(next, id);
            if (f) checkClip(f.clip, options.media, check);
            else if (cmd.type !== 'REMOVE_CLIP') fail(`clip ${id} missing after command`);
          }
          if (problems.length === 0) {
            changes.push(describeCommand(cmd, tl, next));
            touched.forEach((id) => affected.add(id));
            tl = next;
            accepted.push(cmd);
          }
        }
      }
    }
    for (const p of problems) issues.push({ index, message: p });
  });

  if (issues.length) throw new PlanValidationError(issues);

  const finalCheck = TimelineSchema.safeParse(tl);
  if (!finalCheck.success) {
    throw new PlanValidationError([
      { index: -1, message: `resulting timeline is invalid (${finalCheck.error.issues[0].path.join('.')}: ${finalCheck.error.issues[0].message})` },
    ]);
  }

  const result: Timeline = { ...finalCheck.data, duration: adjustDuration(original, finalCheck.data) };
  const existingAfter = new Set(result.tracks.flatMap((t) => t.clips.map((c) => c.id)));
  return {
    commands: accepted,
    timeline: result,
    durationDelta: Math.round((contentEnd(result) - contentEnd(original)) * 1000) / 1000,
    affectedClipIds: [...affected].filter((id) => existingAfter.has(id)),
    changes: summarizeChanges(changes),
  };
}

function touchedClipIds(cmd: SerializedCommand): string[] {
  switch (cmd.type) {
    case 'ADD_CLIP':
      return [cmd.payload.clip.id];
    case 'SPLIT_CLIP':
      return [cmd.payload.clipId, cmd.payload.newClipId];
    case 'REMOVE_CLIP':
    case 'MOVE_CLIP':
    case 'TRIM_CLIP':
    case 'UPDATE_CLIP':
      return [cmd.payload.clipId];
    default:
      return [];
  }
}

const s = (n: number) => `${(Math.round(n * 100) / 100).toFixed(2)}s`;

function describeCommand(cmd: SerializedCommand, before: Timeline, after: Timeline): string {
  switch (cmd.type) {
    case 'ADD_CLIP': {
      const c = cmd.payload.clip;
      const label = c.type === 'text' ? `text "${(c.text?.content ?? '').slice(0, 40)}"` : `${c.type} clip "${c.name}"`;
      return `Add ${label} at ${s(c.start)} for ${s(c.duration)}`;
    }
    case 'REMOVE_CLIP': {
      const f = findClip(before, cmd.payload.clipId);
      return `Remove clip "${f?.clip.name ?? cmd.payload.clipId}"`;
    }
    case 'MOVE_CLIP': {
      const f = findClip(before, cmd.payload.clipId);
      return `Move clip "${f?.clip.name}" from ${s(f?.clip.start ?? 0)} to ${s(cmd.payload.newStart)}`;
    }
    case 'TRIM_CLIP': {
      const f = findClip(before, cmd.payload.clipId);
      return `Trim clip "${f?.clip.name}" to ${s(cmd.payload.newDuration)} (source from ${s(cmd.payload.newSourceStart)})`;
    }
    case 'SPLIT_CLIP': {
      const f = findClip(before, cmd.payload.clipId);
      return `Split clip "${f?.clip.name}" at ${s(cmd.payload.splitTime)}`;
    }
    case 'UPDATE_CLIP': {
      const f = findClip(before, cmd.payload.clipId);
      return `Update ${Object.keys(cmd.payload.updates).join(', ')} of clip "${f?.clip.name}"`;
    }
    case 'ADD_TRACK':
      return `Add ${cmd.payload.track.type} track "${cmd.payload.track.name}"`;
    case 'REMOVE_TRACK': {
      const t = before.tracks.find((x) => x.id === cmd.payload.trackId);
      return `Remove empty track "${t?.name}"`;
    }
  }
  void after;
  return 'Edit';
}

/** Long plans (e.g. silence removal on a long video) are summarised by verb instead of listed 1:1. */
export function summarizeChanges(lines: string[], limit = 40): string[] {
  if (lines.length <= limit) return lines;
  const counts = new Map<string, number>();
  for (const l of lines) {
    const verb = l.split(' ')[0];
    counts.set(verb, (counts.get(verb) ?? 0) + 1);
  }
  return [
    ...lines.slice(0, 10),
    `... ${lines.length - 10} more changes (${[...counts].map(([v, n]) => `${n}x ${v}`).join(', ')})`,
  ];
}
