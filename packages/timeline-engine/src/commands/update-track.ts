import { Timeline, Track, SerializedCommand } from '@ai-video-studio/video-schema';
import { TimelineCommand } from '../core/command';

export type TrackUpdates = Partial<Pick<Track, 'name' | 'isLocked' | 'isMuted' | 'isVisible'>>;

/** Updates track-level flags (lock / mute / visibility / name) as an undoable step. */
export class UpdateTrackCommand implements TimelineCommand {
  readonly id = Math.random().toString(36).substring(2, 9);
  readonly name = 'Update Track';

  private previous: TrackUpdates | null = null;

  constructor(
    public readonly trackId: string,
    public readonly updates: TrackUpdates
  ) {}

  execute(timeline: Timeline): Timeline {
    const target = timeline.tracks.find((t) => t.id === this.trackId);
    if (!target) return timeline;

    const previous: TrackUpdates = {};
    for (const key of Object.keys(this.updates) as (keyof TrackUpdates)[]) {
      (previous as Record<string, unknown>)[key] = target[key];
    }
    this.previous = previous;

    return {
      ...timeline,
      tracks: timeline.tracks.map((t) => (t.id === this.trackId ? { ...t, ...this.updates } : t)),
      version: (timeline.version || 0) + 1,
    };
  }

  undo(timeline: Timeline): Timeline {
    const previous = this.previous;
    if (!previous) return timeline;
    return {
      ...timeline,
      tracks: timeline.tracks.map((t) => (t.id === this.trackId ? { ...t, ...previous } : t)),
      version: (timeline.version || 0) + 1,
    };
  }

  toJSON(): SerializedCommand {
    // Track flag changes are editor-local and are not part of the AI command vocabulary.
    throw new Error('UpdateTrackCommand is not serializable');
  }
}
