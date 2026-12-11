import { create } from 'zustand';
import type { ApiResponse } from '@ai-video-studio/shared-types';
import { api } from '../lib/api';

/** Default price: credits per started minute of rendered video (the server is authoritative). */
export const CREDITS_PER_MINUTE = 5;

export function estimateRenderCredits(durationSeconds: number): number {
  return Math.max(1, Math.ceil((durationSeconds / 60) * CREDITS_PER_MINUTE));
}

interface BillingState {
  workspaceId: string | null;
  balance: number | null;
  error: string | null;
  refresh: (workspaceId?: string | null) => Promise<void>;
  setBalance: (balance: number) => void;
}

export const useBillingStore = create<BillingState>((set, get) => ({
  workspaceId: null,
  balance: null,
  error: null,

  refresh: async (workspaceId) => {
    const id = workspaceId ?? get().workspaceId;
    if (!id) return;
    if (id !== get().workspaceId) set({ workspaceId: id, balance: null });
    try {
      const { data } = await api.get<ApiResponse<{ balance: number }>>(`/billing/workspaces/${id}/credits`);
      if (get().workspaceId === id && typeof data.data?.balance === 'number') {
        set({ balance: data.data.balance, error: null });
      }
    } catch {
      if (get().workspaceId === id) set({ error: 'Could not load credits' });
    }
  },

  setBalance: (balance) => set({ balance }),
}));
