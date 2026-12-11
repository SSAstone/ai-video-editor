'use client';

import { useEffect } from 'react';
import { useEditorStore } from '../stores/editor.store';

function isTypingTarget(target: EventTarget | null): boolean {
  // an open modal owns the keyboard
  if (document.querySelector('[role="dialog"][data-state="open"]')) return true;
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

/** Global editor shortcuts: Space, S (split), Delete/Backspace, Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z / Ctrl+Y, Ctrl/Cmd+S. */
export function useEditorShortcuts() {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target) || e.isComposing) return;
      const store = useEditorStore.getState();
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();

      if (mod && key === 's') {
        e.preventDefault();
        void store.saveTimeline('Manual save');
        return;
      }
      if (mod && key === 'z') {
        e.preventDefault();
        if (e.shiftKey) store.redo();
        else store.undo();
        return;
      }
      if (mod && key === 'y') {
        e.preventDefault();
        store.redo();
        return;
      }
      if (mod || e.altKey) return; // leave other browser shortcuts alone

      if (e.code === 'Space') {
        // a focused button would also "click" on space; the player handles it
        e.preventDefault();
        store.togglePlayPause();
      } else if (key === 's') {
        e.preventDefault();
        store.splitClipAtPlayhead();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (store.selectedClipId) {
          e.preventDefault();
          store.deleteSelectedClip();
        }
      } else if (e.key === 'Home') {
        e.preventDefault();
        store.setCurrentTime(0, true);
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        const fps = store.timeline?.fps ?? 30;
        const step = (e.shiftKey ? 1 : 1 / fps) * (e.key === 'ArrowLeft' ? -1 : 1);
        store.setCurrentTime(store.currentTime + step, true);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
