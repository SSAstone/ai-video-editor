import { describe, it, expect } from 'vitest';
import type { Timeline, Clip } from '@ai-video-studio/video-schema';
import {
  HistoryManager,
  UpdateClipCommand,
  UpdateTrackCommand,
  ReplaceTimelineCommand,
  SplitClipCommand,
} from '../src';

const TRACK = '11111111-1111-4111-8111-111111111111';
const CLIP = '22222222-2222-4222-8222-222222222222';
const NEW = '33333333-3333-4333-8333-333333333333';

function clip(extra: Partial<Clip> = {}): Clip {
  return {
    id: CLIP,
    trackId: TRACK,
    name: 'c',
    type: 'video',
    start: 0,
    duration: 10,
    sourceStart: 0,
    transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, zIndex: 0 },
    audio: { volume: 1, muted: false, speed: 1, fadeInDuration: 0, fadeOutDuration: 0, pan: 0 },
    effects: [],
    ...extra,
  };
}

function timeline(c: Clip = clip()): Timeline {
  return {
    id: '44444444-4444-4444-8444-444444444444',
    name: 't',
    width: 1920,
    height: 1080,
    fps: 30,
    duration: 10,
    backgroundColor: '#000000',
    version: 1,
    tracks: [{ id: TRACK, type: 'video', name: 'V', index: 0, isLocked: false, isMuted: false, isVisible: true, clips: [c] }],
  };
}

const merge = (a: unknown, b: unknown) =>
  a instanceof UpdateClipCommand && b instanceof UpdateClipCommand ? a.mergeWith(b) : null;

describe('history coalescing', () => {
  it('collapses rapid updates of the same property into one undo step', () => {
    const h = new HistoryManager(timeline());
    for (const opacity of [0.9, 0.7, 0.4]) {
      h.executeCoalescing(new UpdateClipCommand(CLIP, { transform: { ...clip().transform, opacity } }), 'k', merge);
    }
    expect(h.getUndoCount()).toBe(1);
    expect(h.getTimeline().tracks[0].clips[0].transform.opacity).toBe(0.4);
    h.undo();
    expect(h.getTimeline().tracks[0].clips[0].transform.opacity).toBe(1);
    h.redo();
    expect(h.getTimeline().tracks[0].clips[0].transform.opacity).toBe(0.4);
  });

  it('does not merge different keys', () => {
    const h = new HistoryManager(timeline());
    h.executeCoalescing(new UpdateClipCommand(CLIP, { name: 'a' }), 'a', merge);
    h.executeCoalescing(new UpdateClipCommand(CLIP, { name: 'b' }), 'b', merge);
    expect(h.getUndoCount()).toBe(2);
  });
});

describe('UpdateTrackCommand', () => {
  it('toggles flags and undoes them', () => {
    const h = new HistoryManager(timeline());
    h.execute(new UpdateTrackCommand(TRACK, { isMuted: true, isLocked: true }));
    expect(h.getTimeline().tracks[0]).toMatchObject({ isMuted: true, isLocked: true });
    h.undo();
    expect(h.getTimeline().tracks[0]).toMatchObject({ isMuted: false, isLocked: false });
  });
});

describe('ReplaceTimelineCommand', () => {
  it('is one undoable step', () => {
    const original = timeline();
    const next = { ...timeline(clip({ name: 'ai' })), version: 5 };
    const h = new HistoryManager(original);
    h.execute(new ReplaceTimelineCommand(next));
    expect(h.getTimeline()).toBe(next);
    h.undo();
    expect(h.getTimeline()).toBe(original);
  });
});

describe('SplitClipCommand transitions', () => {
  it('keeps transitionIn on the first half, transitionOut on the second, and restores all on undo', () => {
    const tin = { id: '55555555-5555-4555-8555-555555555555', type: 'fade' as const, duration: 0.5 };
    const tout = { id: '66666666-6666-4666-8666-666666666666', type: 'fade' as const, duration: 0.5 };
    const original = timeline(clip({ transitionIn: tin, transitionOut: tout }));
    const h = new HistoryManager(original);
    h.execute(new SplitClipCommand(CLIP, 5, NEW));
    const [first, second] = h.getTimeline().tracks[0].clips;
    expect(first.transitionIn).toEqual(tin);
    expect(first.transitionOut).toBeUndefined();
    expect(second.transitionIn).toBeUndefined();
    expect(second.transitionOut).toEqual(tout);
    h.undo();
    expect(h.getTimeline().tracks[0].clips).toEqual(original.tracks[0].clips);
  });
});
