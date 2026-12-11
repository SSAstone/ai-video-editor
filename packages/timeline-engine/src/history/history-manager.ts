import { Timeline } from '@ai-video-studio/video-schema';
import { TimelineCommand } from '../core/command';

export interface HistoryListener {
  (timeline: Timeline, canUndo: boolean, canRedo: boolean): void;
}

export type CommandMerger = (previous: TimelineCommand, next: TimelineCommand) => TimelineCommand | null;

interface CoalesceMeta {
  key: string;
  at: number;
}

export class HistoryManager {
  private undoStack: TimelineCommand[] = [];
  // parallel to undoStack: coalescing info of each entry (null = never merge into it)
  private undoMeta: (CoalesceMeta | null)[] = [];
  private redoStack: TimelineCommand[] = [];
  private listeners: Set<HistoryListener> = new Set();

  constructor(
    private currentTimeline: Timeline,
    private readonly maxHistoryDepth: number = 50
  ) { }

  public getTimeline(): Timeline {
    return this.currentTimeline;
  }

  public setTimeline(timeline: Timeline, resetHistory: boolean = false): void {
    this.currentTimeline = timeline;
    if (resetHistory) {
      this.undoStack = [];
      this.undoMeta = [];
      this.redoStack = [];
    }
    this.notify();
  }

  public execute(command: TimelineCommand): Timeline {
    this.currentTimeline = command.execute(this.currentTimeline);
    this.pushUndo(command, null);

    // Any new command clears the redo stack
    this.redoStack = [];

    this.notify();
    return this.currentTimeline;
  }

  /**
   * Like execute(), but when the previous undo entry carries the same `key` and ran less than
   * `windowMs` ago, both collapse into ONE undo step (e.g. dragging a slider fires many updates).
   * `merge` builds the combined command from (previous, next); returning null disables merging.
   */
  public executeCoalescing(
    command: TimelineCommand,
    key: string,
    merge: CommandMerger,
    windowMs: number = 800
  ): Timeline {
    const now = Date.now();
    const topMeta = this.undoMeta[this.undoMeta.length - 1];
    if (topMeta && topMeta.key === key && now - topMeta.at < windowMs) {
      const previous = this.undoStack[this.undoStack.length - 1];
      const merged = merge(previous, command);
      if (merged) {
        this.undoStack.pop();
        this.undoMeta.pop();
        const restored = previous.undo(this.currentTimeline);
        this.currentTimeline = merged.execute(restored);
        this.undoStack.push(merged);
        this.undoMeta.push({ key, at: now });
        this.redoStack = [];
        this.notify();
        return this.currentTimeline;
      }
    }

    this.currentTimeline = command.execute(this.currentTimeline);
    this.pushUndo(command, { key, at: now });
    this.redoStack = [];
    this.notify();
    return this.currentTimeline;
  }

  private pushUndo(command: TimelineCommand, meta: CoalesceMeta | null): void {
    this.undoStack.push(command);
    this.undoMeta.push(meta);
    if (this.undoStack.length > this.maxHistoryDepth) {
      this.undoStack.shift();
      this.undoMeta.shift();
    }
  }

  public undo(): Timeline | null {
    if (this.undoStack.length === 0) {
      return null;
    }

    const command = this.undoStack.pop()!;
    this.undoMeta.pop();
    this.currentTimeline = command.undo(this.currentTimeline);
    this.redoStack.push(command);

    this.notify();
    return this.currentTimeline;
  }

  public redo(): Timeline | null {
    if (this.redoStack.length === 0) {
      return null;
    }

    const command = this.redoStack.pop()!;
    this.currentTimeline = command.execute(this.currentTimeline);
    this.pushUndo(command, null);

    this.notify();
    return this.currentTimeline;
  }

  public canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  public canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  public getUndoCount(): number {
    return this.undoStack.length;
  }

  public getRedoCount(): number {
    return this.redoStack.length;
  }

  public clear(): void {
    this.undoStack = [];
    this.undoMeta = [];
    this.redoStack = [];
    this.notify();
  }

  public subscribe(listener: HistoryListener): () => void {
    this.listeners.add(listener);
    listener(this.currentTimeline, this.canUndo(), this.canRedo());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener(this.currentTimeline, this.canUndo(), this.canRedo());
    }
  }
}
