'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Clip, Track } from '@ai-video-studio/video-schema';
import { MoveClipCommand, TrimClipCommand } from '@ai-video-studio/timeline-engine';
import { useEditorStore } from '../stores/editor.store';
import { computeMove, computeTrimLeft, computeTrimRight, MoveResult } from '../lib/clip-interactions';
import { isTrackCompatible } from '../lib/timeline-utils';

const DRAG_THRESHOLD_PX = 3;

interface Params {
  clip: Clip;
  track: Track;
  zoom: number;
  elementRef: React.RefObject<HTMLDivElement | null>;
}

/** Track row (data attributes set by TimelineTrack) under the pointer, if any. */
function trackUnderPointer(x: number, y: number): { id: string; top: number } | null {
  for (const el of document.elementsFromPoint(x, y)) {
    const row = (el as HTMLElement).closest?.('[data-track-id]') as HTMLElement | null;
    if (row) return { id: row.dataset.trackId as string, top: row.getBoundingClientRect().top };
  }
  return null;
}

/**
 * Pointer interactions for one timeline clip: move (also across compatible tracks), trim-in, trim-out.
 * Live feedback is applied directly to the DOM; exactly one command is dispatched on release.
 */
export function useClipInteractions({ clip, track, zoom, elementRef }: Params) {
  const [isDragging, setIsDragging] = useState(false);
  const cleanupRef = useRef<(() => void) | null>(null);

  // never leak window listeners if the clip unmounts mid-drag
  useEffect(() => () => cleanupRef.current?.(), []);

  const begin = useCallback(
    (onMove: (e: MouseEvent) => void, onUp: (e: MouseEvent, moved: boolean) => void, startEvent: MouseEvent | React.MouseEvent) => {
      const startX = startEvent.clientX;
      const startY = startEvent.clientY;
      let moved = false;

      const move = (e: MouseEvent) => {
        if (!moved && Math.hypot(e.clientX - startX, e.clientY - startY) < DRAG_THRESHOLD_PX) return;
        moved = true;
        setIsDragging(true);
        onMove(e);
      };
      const up = (e: MouseEvent) => {
        stop();
        setIsDragging(false);
        onUp(e, moved);
      };
      const key = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          stop();
          setIsDragging(false);
          resetVisual();
        }
      };
      const resetVisual = () => {
        const el = elementRef.current;
        if (!el) return;
        el.style.left = `${clip.start * zoom}px`;
        el.style.width = `${Math.max(clip.duration * zoom, 4)}px`;
        el.style.transform = '';
        el.style.zIndex = '';
      };
      const stop = () => {
        window.removeEventListener('mousemove', move);
        window.removeEventListener('mouseup', up);
        window.removeEventListener('keydown', key);
        cleanupRef.current = null;
      };

      window.addEventListener('mousemove', move);
      window.addEventListener('mouseup', up);
      window.addEventListener('keydown', key);
      cleanupRef.current = stop;
    },
    [clip.start, clip.duration, zoom, elementRef]
  );

  const onMoveStart = useCallback(
    (e: React.MouseEvent) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      const store = useEditorStore.getState();
      store.selectClip(clip.id, track.id);
      if (track.isLocked || !store.timeline) return;

      const timeline = store.timeline;
      const originRow = trackUnderPointer(e.clientX, e.clientY);
      let latest: MoveResult = { start: clip.start, trackId: track.id };
      let latestRowTop = originRow?.top ?? 0;
      const startX = e.clientX;

      begin(
        (ev) => {
          const el = elementRef.current;
          const target = trackUnderPointer(ev.clientX, ev.clientY);
          const targetTrack = target ? timeline.tracks.find((t) => t.id === target.id) : null;
          const usableTarget = targetTrack && !targetTrack.isLocked && isTrackCompatible(targetTrack, clip) ? targetTrack : null;
          latest = computeMove({
            timeline,
            clip,
            originTrackId: track.id,
            targetTrack: usableTarget,
            rawStart: clip.start + (ev.clientX - startX) / zoom,
            playhead: useEditorStore.getState().currentTime,
            zoom,
            snapEnabled: !ev.altKey,
            fallback: latest,
          });
          if (usableTarget && target && latest.trackId === usableTarget.id) latestRowTop = target.top;
          if (el) {
            el.style.left = `${latest.start * zoom}px`;
            el.style.transform = `translateY(${latestRowTop - (originRow?.top ?? latestRowTop)}px)`;
            el.style.zIndex = '40';
          }
        },
        () => {
          const el = elementRef.current;
          if (el) {
            el.style.transform = '';
            el.style.zIndex = '';
          }
          if (Math.abs(latest.start - clip.start) > 1e-4 || latest.trackId !== track.id) {
            useEditorStore.getState().dispatchCommand(new MoveClipCommand(clip.id, latest.trackId, latest.start));
          }
        },
        e
      );
    },
    [begin, clip, track, zoom, elementRef]
  );

  const onTrimStart = useCallback(
    (side: 'left' | 'right') => (e: React.MouseEvent) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      const store = useEditorStore.getState();
      store.selectClip(clip.id, track.id);
      if (track.isLocked || !store.timeline) return;

      const timeline = store.timeline;
      const startX = e.clientX;
      const compute = (clientX: number, snapEnabled: boolean) =>
        (side === 'left' ? computeTrimLeft : computeTrimRight)({
          timeline,
          track,
          clip,
          deltaSeconds: (clientX - startX) / zoom,
          playhead: useEditorStore.getState().currentTime,
          zoom,
          snapEnabled,
        });

      begin(
        (ev) => {
          const result = compute(ev.clientX, !ev.altKey);
          const el = elementRef.current;
          if (el) {
            el.style.left = `${result.start * zoom}px`;
            el.style.width = `${Math.max(result.duration * zoom, 4)}px`;
          }
        },
        (ev, moved) => {
          if (!moved) return;
          const result = compute(ev.clientX, !ev.altKey);
          useEditorStore
            .getState()
            .dispatchCommand(new TrimClipCommand(clip.id, result.start, result.duration, result.sourceStart));
        },
        e
      );
    },
    [begin, clip, track, zoom, elementRef]
  );

  return {
    isDragging,
    onMoveStart,
    onTrimLeftStart: onTrimStart('left'),
    onTrimRightStart: onTrimStart('right'),
  };
}
