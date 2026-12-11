'use client';

import { useEffect } from 'react';
import { useEditorStore } from '../stores/editor.store';

/**
 * Persists pending edits when the tab is hidden / closed and warns before leaving with unsaved work
 * (e.g. when a save failed or the timeline is too large for a keepalive request).
 */
export function useUnsavedGuard() {
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') useEditorStore.getState().saveOnUnload();
    };
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      const store = useEditorStore.getState();
      if (!store.isDirty()) return;
      store.saveOnUnload();
      // Edits that could not be flushed keep the browser's native "leave site?" prompt
      if (store.saveStatus === 'error' || store.saveStatus === 'conflict') {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('beforeunload', onBeforeUnload);
    window.addEventListener('pagehide', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('beforeunload', onBeforeUnload);
      window.removeEventListener('pagehide', onVisibility);
    };
  }, []);
}
