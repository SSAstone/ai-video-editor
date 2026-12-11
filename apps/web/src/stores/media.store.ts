import { create } from 'zustand';
import { ApiResponse, MediaAssetDto, MediaStatus, validateUpload } from '@ai-video-studio/shared-types';
import { api, getErrorMessage } from '../lib/api';
import { uuidv4 } from '../lib/uuid';
import { notify } from './notice.store';

export interface MediaState {
  workspaceId: string | null;
  items: MediaAssetDto[];
  isLoading: boolean;
  uploading: { id: string; name: string; progress: number }[];
  load: (workspaceId: string) => Promise<void>;
  upload: (files: File[]) => Promise<void>;
  remove: (id: string) => Promise<void>;
  /** True while at least one asset is still being processed by the media worker. */
  hasPending: () => boolean;
}

export const useMediaStore = create<MediaState>((set, get) => ({
  workspaceId: null,
  items: [],
  isLoading: false,
  uploading: [],

  load: async (workspaceId) => {
    if (get().workspaceId !== workspaceId) set({ workspaceId, items: [] });
    set({ isLoading: true });
    try {
      const { data } = await api.get<ApiResponse<MediaAssetDto[]>>('/media', { params: { workspaceId } });
      if (get().workspaceId === workspaceId) set({ items: data.data ?? [] });
    } catch (err) {
      notify.error(getErrorMessage(err, 'Failed to load media.'));
    } finally {
      if (get().workspaceId === workspaceId) set({ isLoading: false });
    }
  },

  upload: async (files) => {
    const workspaceId = get().workspaceId;
    if (!workspaceId) return;

    for (const file of files) {
      const check = validateUpload(file.name, file.type);
      if (!check.ok) {
        notify.error(`${file.name}: ${check.reason}`);
        continue;
      }
      const entry = { id: uuidv4(), name: file.name, progress: 0 };
      set((s) => ({ uploading: [...s.uploading, entry] }));
      const formData = new FormData();
      formData.append('file', file);
      try {
        const { data } = await api.post<ApiResponse<MediaAssetDto>>('/media/upload', formData, {
          params: { workspaceId },
          headers: { 'Content-Type': 'multipart/form-data' },
          onUploadProgress: (e) => {
            const progress = e.total ? Math.round((e.loaded / e.total) * 100) : 0;
            set((s) => ({ uploading: s.uploading.map((u) => (u.id === entry.id ? { ...u, progress } : u)) }));
          },
        });
        const asset = data.data;
        if (asset && get().workspaceId === workspaceId) {
          set((s) => ({ items: [asset, ...s.items.filter((i) => i.id !== asset.id)] }));
        }
      } catch (err) {
        notify.error(`${file.name}: ${getErrorMessage(err, 'Upload failed.')}`);
      } finally {
        set((s) => ({ uploading: s.uploading.filter((u) => u.id !== entry.id) }));
      }
    }
  },

  remove: async (id) => {
    try {
      await api.delete(`/media/${id}`);
      set((s) => ({ items: s.items.filter((i) => i.id !== id) }));
    } catch (err) {
      notify.error(getErrorMessage(err, 'Could not delete this media.'));
    }
  },

  hasPending: () =>
    get().items.some((i) => i.status === MediaStatus.PENDING || i.status === MediaStatus.PROCESSING),
}));
