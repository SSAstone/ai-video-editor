import { describe, expect, it } from 'vitest';
import { v4 as uuidv4 } from 'uuid';
import { Clip, ClipSchema, Timeline, TimelineSchema } from '@ai-video-studio/video-schema';
import {
  MAX_PLAN_COMMANDS,
  PlanValidationError,
  validateAndDryRun,
} from '../src/ai/planning/validate-plan';
import { buildSilenceRemovalCommands, parseSilenceDetect } from '../src/ai/planning/silence';
import { buildSceneSplitCommands, parseSceneTimes } from '../src/ai/planning/scenes';
import { buildSubtitleCommands, transcriptTimeToTimeline } from '../src/ai/planning/subtitles';
import { mergeRanges, sourceToTimeline, subtractRanges, timelineToSource } from '../src/ai/planning/time-mapping';
import { planLocally } from '../src/ai/planning/local-planner';

const MEDIA_ID = uuidv4();
const media = new Map([[MEDIA_ID, { id: MEDIA_ID, name: 'talk.mp4', type: 'VIDEO', duration: 30, url: '/storage/talk.mp4' }]]);

function clip(partial: Partial<Clip> & { trackId: string }): Clip {
  return ClipSchema.parse({
    id: uuidv4(),
    name: 'Clip',
    type: 'video',
    start: 0,
    duration: 10,
    sourceStart: 0,
    mediaId: MEDIA_ID,
    ...partial,
  });
}

function makeTimeline(opts: { locked?: boolean; clipOverrides?: Partial<Clip> } = {}) {
  const videoTrack = uuidv4();
  const textTrack = uuidv4();
  const c = clip({ trackId: videoTrack, ...opts.clipOverrides });
  const timeline: Timeline = TimelineSchema.parse({
    id: uuidv4(),
    width: 1920,
    height: 1080,
    fps: 30,
    duration: 10,
    version: 3,
    tracks: [
      { id: videoTrack, type: 'video', name: 'Video', index: 0, isLocked: !!opts.locked, clips: [c] },
      { id: textTrack, type: 'text', name: 'Titles', index: 1, clips: [] },
    ],
  });
  return { timeline, clip: c, videoTrack, textTrack };
}

const opts = { media, remapIds: true };

describe('time mapping', () => {
  const { clip: c } = makeTimeline({ clipOverrides: { start: 5, sourceStart: 2, duration: 4, audio: { speed: 2 } as any } });
  it('maps source <-> timeline accounting for start, sourceStart and speed', () => {
    expect(sourceToTimeline(c, 2)).toBeCloseTo(5);
    expect(sourceToTimeline(c, 6)).toBeCloseTo(7); // 4 source seconds at 2x = 2 timeline seconds
    expect(timelineToSource(c, 7)).toBeCloseTo(6);
  });
  it('subtracts and merges ranges', () => {
    expect(mergeRanges([{ start: 3, end: 4 }, { start: 1, end: 3.5 }])).toEqual([{ start: 1, end: 4 }]);
    expect(subtractRanges({ start: 0, end: 10 }, [{ start: 2, end: 3 }, { start: 8, end: 12 }])).toEqual([
      { start: 0, end: 2 },
      { start: 3, end: 8 },
    ]);
  });
  it('maps transcript times with speed', () => {
    expect(transcriptTimeToTimeline(c, 4)).toBeCloseTo(7);
  });
});

describe('ffmpeg output parsing', () => {
  it('parses silencedetect incl. trailing open silence', () => {
    const stderr = `
  Duration: 00:00:10.50, start: 0.000000, bitrate: 128 kb/s
    Stream #0:0: Audio: mp3, 44100 Hz
[silencedetect @ 0x1] silence_start: 2
[silencedetect @ 0x1] silence_end: 4.5 | silence_duration: 2.5
[silencedetect @ 0x1] silence_start: 9`;
    const r = parseSilenceDetect(stderr);
    expect(r.hasAudio).toBe(true);
    expect(r.duration).toBeCloseTo(10.5);
    expect(r.ranges).toEqual([{ start: 2, end: 4.5 }, { start: 9, end: 10.5 }]);
  });
  it('reports missing audio streams', () => {
    expect(parseSilenceDetect('Stream #0:0: Video: h264').hasAudio).toBe(false);
  });
  it('parses showinfo scene times', () => {
    const s = `[Parsed_showinfo_1 @ 0x1] n:   0 pts:  90000 pts_time:1.5 duration: 1\n[Parsed_showinfo_1 @ 0x1] n: 1 pts_time:7.25 x\nother pts_time:99`;
    expect(parseSceneTimes(s)).toEqual([1.5, 7.25]);
  });
});

describe('silence -> commands', () => {
  it('cuts silence, closes gaps and the dry-run produces the expected timeline', () => {
    const { timeline, clip: c } = makeTimeline();
    // silence 2-4 and 6-8 (source seconds) in a 10s clip => 6s should remain minus padding effects
    const silence = new Map([[MEDIA_ID, [{ start: 2, end: 4 }, { start: 6, end: 8 }]]]);
    const built = buildSilenceRemovalCommands(timeline, silence, { padding: 0, minRemoval: 0.25 });
    expect(built.removedSeconds).toBeCloseTo(4, 1);
    const v = validateAndDryRun(built.commands, timeline, opts);
    const clips = v.timeline.tracks[0].clips;
    expect(clips).toHaveLength(3);
    expect(clips.map((x) => [x.start, x.duration, x.sourceStart].map((n) => Math.round(n * 10) / 10))).toEqual([
      [0, 2, 0],
      [2, 2, 4],
      [4, 2, 8],
    ]);
    expect(v.durationDelta).toBeCloseTo(-4, 1);
    expect(v.timeline.duration).toBeCloseTo(6, 1);
    expect(clips.every((x) => x.id !== c.id)).toBe(true);
  });

  it('respects sourceStart and speed', () => {
    const { timeline } = makeTimeline({ clipOverrides: { start: 1, sourceStart: 4, duration: 3, audio: { speed: 2 } as any } });
    // plays source 4..10 ; silence at source 6..8 => keep 4..6 and 8..10 => 1s + 1s at 2x
    const built = buildSilenceRemovalCommands(timeline, new Map([[MEDIA_ID, [{ start: 6, end: 8 }]]]), { padding: 0 });
    const v = validateAndDryRun(built.commands, timeline, opts);
    const clips = v.timeline.tracks[0].clips;
    expect(clips.map((x) => [x.start, x.duration, x.sourceStart])).toEqual([
      [1, 1, 4],
      [2, 1, 8],
    ]);
  });

  it('ripples following clips on the same track', () => {
    const { timeline, videoTrack } = makeTimeline();
    const second = clip({ trackId: videoTrack, start: 10, duration: 5 });
    timeline.tracks[0].clips.push(second);
    const built = buildSilenceRemovalCommands(timeline, new Map([[MEDIA_ID, [{ start: 4, end: 6 }]]]), { padding: 0, clipIds: [timeline.tracks[0].clips[0].id] });
    const v = validateAndDryRun(built.commands, timeline, opts);
    const moved = v.timeline.tracks[0].clips.find((x) => x.id === second.id)!;
    expect(moved.start).toBeCloseTo(8, 1);
  });

  it('keeps fully silent clips untouched with a warning', () => {
    const { timeline } = makeTimeline();
    const built = buildSilenceRemovalCommands(timeline, new Map([[MEDIA_ID, [{ start: 0, end: 10 }]]]), { padding: 0 });
    expect(built.commands).toHaveLength(0);
    expect(built.warnings.join()).toMatch(/silent/);
  });

  it('skips locked tracks', () => {
    const { timeline } = makeTimeline({ locked: true });
    const built = buildSilenceRemovalCommands(timeline, new Map([[MEDIA_ID, [{ start: 2, end: 4 }]]]), { padding: 0 });
    expect(built.commands).toHaveLength(0);
  });
});

describe('scene split commands', () => {
  it('chains splits through the new clip ids', () => {
    const { timeline } = makeTimeline();
    const built = buildSceneSplitCommands(timeline, new Map([[MEDIA_ID, [3, 6, 6.2, 9.9]]]));
    expect(built.splitCount).toBe(2);
    const v = validateAndDryRun(built.commands, timeline, opts);
    expect(v.timeline.tracks[0].clips.map((x) => Math.round(x.start))).toEqual([0, 3, 6]);
  });
});

describe('plan validation (untrusted model output)', () => {
  it('rejects garbage shapes', () => {
    const { timeline } = makeTimeline();
    expect(() => validateAndDryRun('rm -rf /', timeline, opts)).toThrow(PlanValidationError);
    expect(() => validateAndDryRun([{ type: 'RUN_SHELL', payload: { cmd: 'ls' } }], timeline, opts)).toThrow(/invalid command shape/);
    expect(() => validateAndDryRun(new Array(MAX_PLAN_COMMANDS + 1).fill({}), timeline, opts)).toThrow(/max/);
  });

  it('rejects unknown clip ids instead of silently ignoring them', () => {
    const { timeline } = makeTimeline();
    expect(() => validateAndDryRun([{ type: 'REMOVE_CLIP', payload: { clipId: uuidv4() } }], timeline, opts)).toThrow(/does not exist/);
  });

  it('rejects edits on locked tracks', () => {
    const { timeline, clip: c } = makeTimeline({ locked: true });
    expect(() => validateAndDryRun([{ type: 'REMOVE_CLIP', payload: { clipId: c.id } }], timeline, opts)).toThrow(/locked/);
  });

  it('rejects splits outside the clip and trims reading past the source', () => {
    const { timeline, clip: c } = makeTimeline();
    expect(() =>
      validateAndDryRun([{ type: 'SPLIT_CLIP', payload: { clipId: c.id, splitTime: 99, newClipId: uuidv4() } }], timeline, opts)
    ).toThrow(/not inside/);
    expect(() =>
      validateAndDryRun([{ type: 'TRIM_CLIP', payload: { clipId: c.id, newStart: 0, newDuration: 10, newSourceStart: 25 } }], timeline, opts)
    ).toThrow(/past the end of its source/);
  });

  it('rejects a text clip on a video track and unknown media', () => {
    const { timeline, videoTrack, textTrack } = makeTimeline();
    const text = (trackId: string) => ({
      type: 'ADD_CLIP',
      payload: {
        trackId,
        clip: { id: uuidv4(), trackId, type: 'text', name: 't', start: 0, duration: 2, text: { content: 'hi' } },
      },
    });
    expect(() => validateAndDryRun([text(videoTrack)], timeline, opts)).toThrow(/cannot go on/);
    expect(() => validateAndDryRun([text(textTrack)], timeline, opts)).not.toThrow();
    const bad = { type: 'ADD_CLIP', payload: { trackId: videoTrack, clip: { id: uuidv4(), trackId: videoTrack, type: 'video', name: 'x', start: 20, duration: 2, mediaId: uuidv4() } } };
    expect(() => validateAndDryRun([bad], timeline, opts)).toThrow(/unknown media/);
  });

  it('replaces model-chosen ids with server uuids and resolves later references', () => {
    const { timeline, textTrack } = makeTimeline();
    const raw = [
      { type: 'ADD_CLIP', payload: { trackId: textTrack, clip: { id: 'my-new-clip', trackId: textTrack, type: 'text', name: 'A', start: 0, duration: 3, text: { content: 'Hello' } } } },
      { type: 'UPDATE_CLIP', payload: { clipId: 'my-new-clip', updates: { name: 'B' } } },
    ];
    const v = validateAndDryRun(raw, timeline, opts);
    const added = v.timeline.tracks[1].clips[0];
    expect(added.id).not.toBe('my-new-clip');
    expect(added.name).toBe('B');
    expect(v.commands).toHaveLength(2);
  });

  it('does not let UPDATE_CLIP schema defaults clobber untouched audio/transform fields', () => {
    const { timeline, clip: c } = makeTimeline({ clipOverrides: { audio: { volume: 0.5, speed: 1 } as any } });
    const v = validateAndDryRun([{ type: 'UPDATE_CLIP', payload: { clipId: c.id, updates: { audio: { speed: 2 } } } }], timeline, opts);
    const updated = v.timeline.tracks[0].clips[0];
    expect(updated.audio.speed).toBe(2);
    expect(updated.audio.volume).toBe(0.5);
  });

  it('forbids re-pointing media through UPDATE_CLIP and removing non-empty tracks', () => {
    const { timeline, clip: c, videoTrack } = makeTimeline();
    expect(() =>
      validateAndDryRun([{ type: 'UPDATE_CLIP', payload: { clipId: c.id, updates: { mediaId: uuidv4() } } }], timeline, opts)
    ).toThrow(/not allowed/);
    expect(() => validateAndDryRun([{ type: 'REMOVE_TRACK', payload: { trackId: videoTrack } }], timeline, opts)).toThrow(/still has clips/);
  });

  it('does not mutate the input timeline during dry-run', () => {
    const { timeline, clip: c } = makeTimeline();
    const snapshot = JSON.stringify(timeline);
    validateAndDryRun([{ type: 'REMOVE_CLIP', payload: { clipId: c.id } }], timeline, opts);
    expect(JSON.stringify(timeline)).toBe(snapshot);
  });

  it('computes durationDelta from the dry-run', () => {
    const { timeline, clip: c } = makeTimeline();
    const v = validateAndDryRun([{ type: 'TRIM_CLIP', payload: { clipId: c.id, newStart: 0, newDuration: 4, newSourceStart: 0 } }], timeline, opts);
    expect(v.durationDelta).toBeCloseTo(-6);
  });
});

describe('local planner', () => {
  const plan = (prompt: string, tl = makeTimeline()) => ({ out: planLocally({ prompt, timeline: tl.timeline, media: [], selectedClipIds: [] }), tl });

  it('adds a quoted title', () => {
    const { out, tl } = plan('Add a title "Hello World" for 5 seconds');
    const v = validateAndDryRun(out.commands, tl.timeline, opts);
    const titles = v.timeline.tracks.find((t) => t.name === 'Titles')!.clips;
    expect(titles[0].text?.content).toBe('Hello World');
    expect(titles[0].duration).toBeCloseTo(5);
  });

  it('speeds up the clip and shortens the timeline', () => {
    const { out, tl } = plan('speed up the video 2x');
    const v = validateAndDryRun(out.commands, tl.timeline, opts);
    const c = v.timeline.tracks[0].clips[0];
    expect(c.audio.speed).toBe(2);
    expect(c.duration).toBeCloseTo(5);
  });

  it('trims the end and the start', () => {
    const a = plan('cut 3 seconds from the end');
    expect(validateAndDryRun(a.out.commands, a.tl.timeline, opts).timeline.tracks[0].clips[0].duration).toBeCloseTo(7);
    const b = plan('trim the first 2 seconds');
    const c = validateAndDryRun(b.out.commands, b.tl.timeline, opts).timeline.tracks[0].clips[0];
    expect(c.sourceStart).toBeCloseTo(2);
    expect(c.duration).toBeCloseTo(8);
  });

  it('requests real analyses for silence and scenes', () => {
    expect(plan('remove the silence').out.analyses).toEqual([{ type: 'remove_silence', thresholdDb: undefined, minSilenceSeconds: undefined }]);
    expect(plan('split at scene changes').out.analyses).toEqual([{ type: 'split_scenes' }]);
  });

  it('answers unsupported requests honestly with zero commands', () => {
    for (const prompt of ['make it look cinematic', 'resize to 9:16', 'add subtitles', 'remove silence and speed up']) {
      const { out } = plan(prompt);
      expect(out.commands).toEqual([]);
      expect(out.analyses).toEqual([]);
      expect(String(out.explanation)).toMatch(/Supported requests|one clip-changing|subtitles|aspect/);
    }
  });
});

describe('subtitles', () => {
  it('creates a Subtitles track and maps segment times', () => {
    const { timeline, clip: c } = makeTimeline({ clipOverrides: { start: 2, sourceStart: 5, duration: 10, audio: { speed: 2 } as any, sourceDuration: 30 } });
    const built = buildSubtitleCommands(timeline, [
      { clip: c, segments: [{ start: 0, end: 2, text: ' Hello  there ' }, { start: 2, end: 4, text: 'world' }, { start: 3, end: 3.01, text: 'blip' }] },
    ]);
    expect(built.cueCount).toBe(2);
    expect(built.commands[0].type).toBe('ADD_TRACK');
    const v = validateAndDryRun(built.commands, timeline, opts);
    const sub = v.timeline.tracks.find((t) => t.name === 'Subtitles')!;
    expect(sub.clips.map((x) => [x.text?.content, x.start, x.duration])).toEqual([
      ['Hello there', 2, 1],
      ['world', 3, 1],
    ]);
  });

  it('refuses a locked subtitle track', () => {
    const { timeline, clip: c } = makeTimeline();
    timeline.tracks[1].name = 'Subtitles';
    timeline.tracks[1].isLocked = true;
    expect(buildSubtitleCommands(timeline, [{ clip: c, segments: [{ start: 0, end: 1, text: 'x' }] }]).error).toMatch(/locked/);
  });
});
