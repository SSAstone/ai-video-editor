import { Timeline, SerializedCommand } from '@ai-video-studio/video-schema';
import { TimelineCommand } from '../core/command';

/**
 * Replaces the whole timeline (e.g. after the server applied an AI plan) as a single undoable step.
 * Undo restores exactly the timeline that was current when the command executed.
 */
export class ReplaceTimelineCommand implements TimelineCommand {
  readonly id = Math.random().toString(36).substring(2, 9);
  readonly name: string;

  private previous: Timeline | null = null;

  constructor(
    public readonly next: Timeline,
    name = 'Replace Timeline'
  ) {
    this.name = name;
  }

  execute(timeline: Timeline): Timeline {
    this.previous = timeline;
    return this.next;
  }

  undo(timeline: Timeline): Timeline {
    return this.previous ?? timeline;
  }

  toJSON(): SerializedCommand {
    throw new Error('ReplaceTimelineCommand is not serializable');
  }
}
