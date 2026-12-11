'use client';

import { useEffect } from 'react';
import { useEditorStore } from '../stores/editor.store';

/** Drives the timeline clock with requestAnimationFrame while playing and stops at `endTime`. */
export function usePlaybackLoop(isPlaying: boolean, endTime: number) {
  useEffect(() => {
    if (!isPlaying) return;
    let frameId = 0;
    let last = performance.now();

    const tick = (now: number) => {
      const delta = Math.min((now - last) / 1000, 0.25); // a throttled tab must not make the playhead jump
      last = now;
      const store = useEditorStore.getState();
      const next = store.currentTime + delta;
      if (next >= endTime) {
        store.setCurrentTime(endTime, true);
        store.setIsPlaying(false);
        return;
      }
      store.setCurrentTime(next, false);
      frameId = requestAnimationFrame(tick);
    };

    frameId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frameId);
  }, [isPlaying, endTime]);
}
