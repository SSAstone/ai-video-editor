import { create } from 'zustand';
import { Clip, Timeline, TimelineSchema, TrackType } from '@ai-video-studio/video-schema';
import { MediaAssetDto } from '@ai-video-studio/shared-types';
import {
  HistoryManager,
  TimelineCommand,
  AddClipCommand,
  RemoveClipCommand,
  ReplaceTimelineCommand,
  SplitClipCommand,
  UpdateClipCommand,
  UpdateTrackCommand,
  TrackUpdates,
  quantizeToFrames,
} from '@ai-video-studio/timeline-engine';
import { api, getErrorMessage, getErrorStatus } from '../lib/api';
import { API_URL } from '../lib/config';
import { tokenStore } from '../lib/tokens';
import { uuidv4 } from '../lib/uuid';
import { buildMediaClip, buildTextClip, TextPreset } from '../lib/clip-factory';
import {
  findClip,
  findFreeStart,
  getContentDuration,
  getPlayableDuration,
  overlapsTrack,
  trackTypeForClip,
} from '../lib/timeline-utils';
import { notify } from './notice.store';

export type SaveStatus = 'saved' | 'saving' | 'unsaved' | 'error' | 'conflict';
export type LoadStatus = 'idle' | 'loading' | 'ready' | 'error';

const AUTOSAVE_DELAY_MS = 1500;
const AUTOSAVE_RETRY_MS = 5000;
const COALESCE_WINDOW_MS = 800;
/** Browsers cap keepalive request bodies at 64KiB. */
const KEEPALIVE_LIMIT_BYTES = 60_000;

interface EditorState {
  projectId: string | null;
  workspaceId: string | null;
  projectName: string;
  aspectRatio: string;
  timeline: Timeline | null;
  history: HistoryManager | null;
  /** Version the server holds for the timeline; sent as `baseVersion` for optimistic concurrency. */
  serverVersion: number | null;
  loadStatus: LoadStatus;
  loadError: string | null;
  selectedClipId: string | null;
  selectedTrackId: string | null;
  currentTime: number;
  isPlaying: boolean;
  zoom: number;
  saveStatus: SaveStatus;
  saveError: string | null;
  canUndo: boolean;
  canRedo: boolean;
  activeSidebarTab: string;

  loadProject: (projectId: string) => Promise<void>;
  closeProject: () => Promise<void>;
  dispatchCommand: (cmd: TimelineCommand) => void;
  undo: () => void;
  redo: () => void;
  setCurrentTime: (time: number, snapToFrame?: boolean) => void;
  setIsPlaying: (isPlaying: boolean) => void;
  togglePlayPause: () => void;
  setZoom: (zoom: number) => void;
  selectClip: (clipId: string | null, trackId?: string | null) => void;
  setActiveSidebarTab: (tab: string) => void;
  saveTimeline: (changeSummary?: string) => Promise<boolean>;
  /** Saves pending edits right now (used before exporting / leaving). Resolves true when nothing is left unsaved. */
  flushSave: () => Promise<boolean>;
  /** Best-effort synchronous-ish save for page unload (keepalive fetch). */
  saveOnUnload: () => void;
  isDirty: () => boolean;
  renameProject: (name: string) => Promise<void>;
  splitClipAtPlayhead: () => void;
  deleteSelectedClip: () => void;
  updateSelectedClip: (updates: Partial<Clip>) => void;
  updateTrack: (trackId: string, updates: TrackUpdates) => void;
  addMediaClip: (asset: MediaAssetDto) => boolean;
  addTextClip: (preset: TextPreset) => boolean;
  /** Loads a server-produced timeline (e.g. applied AI plan) as ONE undoable step. */
  replaceTimeline: (timeline: Timeline, serverVersion: number | null, persisted: boolean) => void;
  getSelectedClip: () => Clip | null;
  isClipEditable: (clipId: string) => boolean;
}

// Module-level mutable bookkeeping (not render state)
let autosaveTimer: ReturnType<typeof setTimeout> | null = null;
let unsubscribeHistory: (() => void) | null = null;
let savedTimeline: Timeline | null = null;
let savePromise: Promise<boolean> | null = null;
let queuedSummary: string | null = null;
let loadToken = 0;

function clearAutosave() {
  if (autosaveTimer) {
    clearTimeout(autosaveTimer);
    autosaveTimer = null;
  }
}

/** The timeline as stored on the server: duration always matches the real content. */
function toPersistedTimeline(timeline: Timeline): Timeline {
  return { ...timeline, duration: getContentDuration(timeline) };
}

const INITIAL: Pick<
  EditorState,
  | 'projectId'
  | 'workspaceId'
  | 'projectName'
  | 'aspectRatio'
  | 'timeline'
  | 'history'
  | 'serverVersion'
  | 'loadStatus'
  | 'loadError'
  | 'selectedClipId'
  | 'selectedTrackId'
  | 'currentTime'
  | 'isPlaying'
  | 'saveStatus'
  | 'saveError'
  | 'canUndo'
  | 'canRedo'
> = {
  projectId: null,
  workspaceId: null,
  projectName: 'Untitled Video',
  aspectRatio: '16:9',
  timeline: null,
  history: null,
  serverVersion: null,
  loadStatus: 'idle',
  loadError: null,
  selectedClipId: null,
  selectedTrackId: null,
  currentTime: 0,
  isPlaying: false,
  saveStatus: 'saved',
  saveError: null,
  canUndo: false,
  canRedo: false,
};

export const useEditorStore = create<EditorState>((set, get) => {
  function resetState() {
    clearAutosave();
    unsubscribeHistory?.();
    unsubscribeHistory = null;
    savedTimeline = null;
    queuedSummary = null;
    set({ ...INITIAL });
  }

  function scheduleAutosave(delay = AUTOSAVE_DELAY_MS) {
    clearAutosave();
    autosaveTimer = setTimeout(() => {
      autosaveTimer = null;
      void get().saveTimeline();
    }, delay);
  }

  async function saveOnce(summary: string): Promise<boolean> {
    const { projectId, timeline, serverVersion } = get();
    if (!projectId || !timeline) return false;
    if (timeline === savedTimeline) {
      if (get().saveStatus !== 'conflict') set({ saveStatus: 'saved', saveError: null });
      return true;
    }

    set({ saveStatus: 'saving', saveError: null });
    try {
      const { data } = await api.put<{ data?: { version?: number } }>(`/projects/${projectId}/timeline`, {
        timeline: toPersistedTimeline(timeline),
        changeSummary: summary,
        ...(serverVersion !== null ? { baseVersion: serverVersion } : {}),
      });
      if (get().projectId !== projectId) return true; // user navigated away mid-request
      savedTimeline = timeline;
      const newVersion = data.data?.version ?? (serverVersion !== null ? serverVersion + 1 : null);
      const stillCurrent = get().timeline === timeline;
      set({ serverVersion: newVersion, saveStatus: stillCurrent ? 'saved' : 'unsaved', saveError: null });
      return true;
    } catch (err) {
      if (get().projectId !== projectId) return false;
      const message = getErrorMessage(err, 'Could not save the timeline.');
      if (getErrorStatus(err) === 409) {
        clearAutosave();
        set({ saveStatus: 'conflict', saveError: message });
      } else {
        set({ saveStatus: 'error', saveError: message });
        scheduleAutosave(AUTOSAVE_RETRY_MS);
      }
      return false;
    }
  }

  async function runSaves(first: string): Promise<boolean> {
    let summary: string | null = first;
    let ok = true;
    while (summary !== null) {
      queuedSummary = null;
      ok = await saveOnce(summary);
      if (!ok) return false;
      summary = get().timeline !== savedTimeline ? (queuedSummary ?? null) : null;
    }
    return ok;
  }

  function onHistoryChange(tl: Timeline, canUndo: boolean, canRedo: boolean) {
    const state = get();
    const dirty = tl !== savedTimeline;
    const selectedStillExists = !state.selectedClipId || !!findClip(tl, state.selectedClipId);
    const limit = getPlayableDuration(tl);
    set({
      timeline: tl,
      canUndo,
      canRedo,
      ...(selectedStillExists ? {} : { selectedClipId: null, selectedTrackId: null }),
      currentTime: Math.min(state.currentTime, Math.max(limit, 0)),
      saveStatus: state.saveStatus === 'conflict' ? 'conflict' : dirty ? 'unsaved' : 'saved',
    });
    if (dirty && state.saveStatus !== 'conflict') scheduleAutosave();
    else if (!dirty) clearAutosave();
  }

  function attachHistory(timeline: Timeline): HistoryManager {
    unsubscribeHistory?.();
    const history = new HistoryManager(timeline);
    let initial = true;
    unsubscribeHistory = history.subscribe((tl, canUndo, canRedo) => {
      // subscribe() replays the current state once; that is not an edit
      if (initial) {
        initial = false;
        return;
      }
      onHistoryChange(tl, canUndo, canRedo);
    });
    return history;
  }

  function guardEditable(clipId: string | null): Clip | null {
    const { timeline } = get();
    if (!timeline || !clipId) return null;
    const found = findClip(timeline, clipId);
    if (!found) return null;
    if (found.track.isLocked) {
      notify.info(`Track "${found.track.name}" is locked. Unlock it to edit this clip.`);
      return null;
    }
    return found.clip;
  }

  /** Picks the track a new clip should land on: an unlocked track of the right type, preferring a free slot. */
  function pickTrack(trackType: TrackType, start: number, duration: number) {
    const { timeline } = get();
    if (!timeline) return null;
    const candidates = timeline.tracks.filter((t) => t.type === trackType && !t.isLocked);
    if (candidates.length === 0) return null;
    const free = candidates.find((t) => !overlapsTrack(t, start, duration));
    return free ?? candidates[0];
  }

  return {
    ...INITIAL,
    zoom: 60,
    activeSidebarTab: 'media',

    loadProject: async (projectId) => {
      const token = ++loadToken;
      // Never lose edits of the project we are leaving
      if (get().projectId && get().projectId !== projectId) await get().flushSave();
      resetState();
      set({ loadStatus: 'loading' });

      try {
        const { data } = await api.get(`/projects/${projectId}`);
        if (token !== loadToken) return; // superseded by a newer load
        const project = data.data;
        const parsed = TimelineSchema.safeParse(project?.timeline);
        if (!project || !parsed.success) {
          set({ loadStatus: 'error', loadError: 'This project has an invalid timeline and cannot be opened.' });
          return;
        }
        const timeline = parsed.data;
        savedTimeline = timeline;
        const history = attachHistory(timeline);
        set({
          projectId: project.id,
          workspaceId: project.workspaceId ?? null,
          projectName: project.name,
          aspectRatio: project.aspectRatio ?? '16:9',
          timeline,
          history,
          serverVersion: timeline.version ?? 1,
          loadStatus: 'ready',
          loadError: null,
        });
      } catch (err) {
        if (token !== loadToken) return;
        const status = getErrorStatus(err);
        set({
          loadStatus: 'error',
          loadError:
            status === 404 || status === 403
              ? 'Project not found, or you do not have access to it.'
              : getErrorMessage(err, 'Failed to load the project.'),
        });
      }
    },

    closeProject: async () => {
      const projectId = get().projectId;
      const token = ++loadToken;
      if (projectId) await get().flushSave();
      // a newer loadProject() owns the state now: do not wipe what it loaded
      if (loadToken === token && get().projectId === projectId) resetState();
    },

    dispatchCommand: (cmd) => {
      get().history?.execute(cmd);
    },

    undo: () => {
      const { history } = get();
      if (history?.canUndo()) history.undo();
    },

    redo: () => {
      const { history } = get();
      if (history?.canRedo()) history.redo();
    },

    setCurrentTime: (time, snapToFrame = false) => {
      const { timeline } = get();
      const max = timeline ? getContentDuration(timeline) : 0;
      const clamped = Math.max(0, Math.min(time, max));
      set({ currentTime: snapToFrame ? quantizeToFrames(clamped, timeline?.fps || 30) : clamped });
    },

    setIsPlaying: (isPlaying) => set({ isPlaying }),

    togglePlayPause: () => {
      const { isPlaying, currentTime, timeline } = get();
      if (!timeline) return;
      const playable = getPlayableDuration(timeline);
      if (!isPlaying && playable <= 0) return;
      if (!isPlaying && currentTime >= playable - 0.05) {
        set({ currentTime: 0, isPlaying: true });
        return;
      }
      set({ isPlaying: !isPlaying });
    },

    setZoom: (zoom) => set({ zoom: Math.max(10, Math.min(zoom, 300)) }),

    selectClip: (clipId, trackId) => set({ selectedClipId: clipId, selectedTrackId: trackId ?? null }),

    setActiveSidebarTab: (tab) => set({ activeSidebarTab: tab }),

    isDirty: () => {
      const { timeline } = get();
      return !!timeline && timeline !== savedTimeline;
    },

    saveTimeline: async (changeSummary) => {
      if (get().saveStatus === 'conflict') return false;
      clearAutosave();
      const summary = changeSummary ?? 'Autosave';
      if (savePromise) {
        queuedSummary = summary;
        return savePromise;
      }
      const promise = runSaves(summary).finally(() => {
        savePromise = null;
      });
      savePromise = promise;
      return promise;
    },

    flushSave: async () => {
      if (get().saveStatus === 'conflict') return false;
      clearAutosave();
      if (savePromise) await savePromise;
      if (!get().isDirty()) return true;
      return get().saveTimeline();
    },

    saveOnUnload: () => {
      const { projectId, timeline, serverVersion, saveStatus } = get();
      const token = tokenStore.getAccess();
      if (!projectId || !timeline || !token || saveStatus === 'conflict' || timeline === savedTimeline) return;
      const body = JSON.stringify({
        timeline: toPersistedTimeline(timeline),
        changeSummary: 'Autosave on close',
        ...(serverVersion !== null ? { baseVersion: serverVersion } : {}),
      });
      if (body.length > KEEPALIVE_LIMIT_BYTES) return; // the beforeunload prompt covers this case
      void fetch(`${API_URL}/api/projects/${projectId}/timeline`, {
        method: 'PUT',
        keepalive: true,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body,
      }).catch(() => undefined);
    },

    renameProject: async (name) => {
      const { projectId, projectName } = get();
      const trimmed = name.trim();
      if (!projectId || !trimmed || trimmed === projectName) return;
      try {
        await api.patch(`/projects/${projectId}`, { name: trimmed });
        if (get().projectId === projectId) set({ projectName: trimmed });
      } catch (err) {
        notify.error(getErrorMessage(err, 'Could not rename the project.'));
      }
    },

    splitClipAtPlayhead: () => {
      const { timeline, currentTime, selectedClipId, history } = get();
      if (!timeline || !history) return;

      let target: Clip | null = null;
      if (selectedClipId) {
        target = guardEditable(selectedClipId);
        if (!target) return;
      } else {
        for (const track of [...timeline.tracks].reverse()) {
          if (track.isLocked || !track.isVisible) continue;
          const found = track.clips.find((c) => currentTime > c.start + 0.05 && currentTime < c.start + c.duration - 0.05);
          if (found) {
            target = found;
            break;
          }
        }
      }
      if (!target) return;

      if (currentTime <= target.start + 0.05 || currentTime >= target.start + target.duration - 0.05) {
        notify.info('Move the playhead inside the clip to split it.');
        return;
      }

      const newClipId = uuidv4();
      history.execute(new SplitClipCommand(target.id, currentTime, newClipId));
      set({ selectedClipId: newClipId });
    },

    deleteSelectedClip: () => {
      const { selectedClipId, history } = get();
      if (!history || !guardEditable(selectedClipId) || !selectedClipId) return;
      history.execute(new RemoveClipCommand(selectedClipId));
      set({ selectedClipId: null, selectedTrackId: null });
    },

    updateSelectedClip: (updates) => {
      const { selectedClipId, history } = get();
      if (!history || !selectedClipId || !guardEditable(selectedClipId)) return;
      const keys = Object.keys(updates).sort().join(',');
      history.executeCoalescing(
        new UpdateClipCommand(selectedClipId, updates),
        `update:${selectedClipId}:${keys}`,
        (prev, next) =>
          prev instanceof UpdateClipCommand && next instanceof UpdateClipCommand ? prev.mergeWith(next) : null,
        COALESCE_WINDOW_MS
      );
    },

    updateTrack: (trackId, updates) => {
      get().history?.execute(new UpdateTrackCommand(trackId, updates));
    },

    addMediaClip: (asset) => {
      const { timeline, currentTime, history } = get();
      if (!timeline || !history) return false;

      const probe = buildMediaClip(asset, '', 0, timeline.fps);
      if (!probe) {
        notify.error(`"${asset.name}" has no readable duration yet and cannot be added.`);
        return false;
      }
      const trackType = trackTypeForClip(probe.type);
      const track = pickTrack(trackType, currentTime, probe.duration);
      if (!track) {
        notify.error(`There is no unlocked ${trackType} track. Add or unlock one in the timeline.`);
        return false;
      }
      const start = findFreeStart(track, currentTime, probe.duration);
      const clip = buildMediaClip(asset, track.id, start, timeline.fps);
      if (!clip) return false;
      history.execute(new AddClipCommand(track.id, clip));
      set({ selectedClipId: clip.id, selectedTrackId: track.id });
      return true;
    },

    addTextClip: (preset) => {
      const { timeline, currentTime, history } = get();
      if (!timeline || !history) return false;
      const track = pickTrack('text', currentTime, 4);
      if (!track) {
        notify.error('There is no unlocked text track. Add or unlock one in the timeline.');
        return false;
      }
      const start = findFreeStart(track, currentTime, 4);
      const clip = buildTextClip(preset, track.id, start);
      history.execute(new AddClipCommand(track.id, clip));
      set({ selectedClipId: clip.id, selectedTrackId: track.id });
      return true;
    },

    replaceTimeline: (next, serverVersion, persisted) => {
      const { history } = get();
      if (!history) return;
      history.execute(new ReplaceTimelineCommand(next, 'Apply AI plan'));
      // the history listener ran with a not-yet-saved timeline; fix status if the server already has it
      if (persisted) {
        savedTimeline = get().timeline;
        clearAutosave();
        set({ serverVersion: serverVersion ?? get().serverVersion, saveStatus: 'saved', saveError: null });
      }
    },

    getSelectedClip: () => {
      const { timeline, selectedClipId } = get();
      if (!timeline || !selectedClipId) return null;
      return findClip(timeline, selectedClipId)?.clip ?? null;
    },

    isClipEditable: (clipId) => {
      const { timeline } = get();
      const found = timeline ? findClip(timeline, clipId) : null;
      return !!found && !found.track.isLocked;
    },
  };
});
