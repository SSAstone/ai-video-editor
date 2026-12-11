import { create } from 'zustand';

export type NoticeKind = 'info' | 'success' | 'error';

export interface Notice {
  id: number;
  kind: NoticeKind;
  message: string;
}

interface NoticeState {
  notices: Notice[];
  push: (kind: NoticeKind, message: string, ttlMs?: number) => void;
  dismiss: (id: number) => void;
}

let nextId = 1;

export const useNoticeStore = create<NoticeState>((set, get) => ({
  notices: [],
  push: (kind, message, ttlMs = 5000) => {
    const id = nextId++;
    set((s) => ({ notices: [...s.notices.slice(-3), { id, kind, message }] }));
    setTimeout(() => get().dismiss(id), ttlMs);
  },
  dismiss: (id) => set((s) => ({ notices: s.notices.filter((n) => n.id !== id) })),
}));

export const notify = {
  info: (message: string) => useNoticeStore.getState().push('info', message),
  success: (message: string) => useNoticeStore.getState().push('success', message),
  error: (message: string) => useNoticeStore.getState().push('error', message, 8000),
};
