'use client';

import { useEffect } from 'react';
import { SocketEvents } from '@ai-video-studio/shared-types';
import { useAuthStore } from '../stores/auth.store';
import { useMediaStore } from '../stores/media.store';
import { socketClient } from '../lib/socket';

/** Loads the workspace media list and keeps it live via media:ready / media:failed socket events. */
export function useMediaLibrary() {
  const workspaceId = useAuthStore((s) => s.workspace?.id);
  const load = useMediaStore((s) => s.load);

  useEffect(() => {
    if (!workspaceId) return;
    void load(workspaceId);
    const leave = socketClient.joinWorkspace(workspaceId);
    const refresh = () => void load(workspaceId);
    const offReady = socketClient.on(SocketEvents.MEDIA_READY, refresh);
    const offFailed = socketClient.on(SocketEvents.MEDIA_FAILED, refresh);
    return () => {
      offReady();
      offFailed();
      leave();
    };
  }, [workspaceId, load]);

  return useMediaStore();
}
