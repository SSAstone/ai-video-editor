'use client';

import React, { memo, useEffect, useRef, useState } from 'react';
import { Clip, Track } from '@ai-video-studio/video-schema';
import { useEditorStore } from '../../stores/editor.store';
import { resolveMediaUrl } from '../../lib/media';
import { getVideoThumbnails } from '../../lib/thumbnail-generator';
import { useClipInteractions } from '../../hooks/useClipInteractions';
import { ClipWaveform } from './ClipWaveform';

interface TimelineClipProps {
  clip: Clip;
  track: Track;
  zoom: number; // pixels per second
}

const TILE_WIDTH = 60;

function TimelineClipBase({ clip, track, zoom }: TimelineClipProps) {
  const isSelected = useEditorStore((s) => s.selectedClipId === clip.id);
  const elementRef = useRef<HTMLDivElement>(null);
  const { isDragging, onMoveStart, onTrimLeftStart, onTrimRightStart } = useClipInteractions({
    clip,
    track,
    zoom,
    elementRef,
  });
  const isLocked = track.isLocked;

  const left = clip.start * zoom;
  const width = Math.max(clip.duration * zoom, 16);
  const tileCount = Math.max(1, Math.ceil(width / TILE_WIDTH));

  const [thumbnails, setThumbnails] = useState<string[]>([]);
  useEffect(() => {
    let active = true;
    if (clip.type === 'video' && clip.mediaUrl) {
      const count = Math.min(10, Math.max(2, Math.ceil(width / TILE_WIDTH)));
      void getVideoThumbnails(resolveMediaUrl(clip.mediaUrl), count, clip.sourceStart || 0, clip.duration).then((frames) => {
        if (active && frames.length > 0) setThumbnails(frames);
      });
    }
    return () => {
      active = false;
    };
  }, [clip.mediaUrl, clip.type, clip.sourceStart, clip.duration, width]);

  const borderClass = isSelected
    ? 'border-2 border-amber-400 ring-2 ring-amber-400/40'
    : 'border border-amber-500/60 hover:border-amber-400/80';

  const handleClass = `absolute top-0 bottom-0 w-3 cursor-ew-resize flex items-center justify-center z-20 transition-all ${
    isSelected ? 'bg-amber-400 opacity-100 shadow-md' : 'bg-amber-400/60 hover:bg-amber-400 opacity-0 group-hover:opacity-100'
  }`;

  return (
    <div
      ref={elementRef}
      onMouseDown={onMoveStart}
      style={{ left: `${left}px`, width: `${width}px` }}
      title={clip.name}
      className={`group absolute top-1 bottom-1 rounded-md ${borderClass} bg-gray-950 overflow-hidden ${
        isLocked ? 'cursor-not-allowed opacity-70' : 'cursor-grab active:cursor-grabbing'
      } select-none shadow-md z-10 ${isDragging ? 'opacity-85 shadow-xl' : ''}`}
    >
      {clip.type === 'video' && thumbnails.length > 0 && (
        <div className="absolute inset-0 flex overflow-hidden pointer-events-none select-none">
          {Array.from({ length: tileCount }).map((_, i) => (
            // eslint-disable-next-line @next/next/no-img-element -- generated data URLs, nothing to optimise
            <img
              key={i}
              src={thumbnails[i % thumbnails.length]}
              alt=""
              className="h-full object-cover shrink-0 border-r border-black/50"
              style={{ width: `${TILE_WIDTH}px` }}
              draggable={false}
            />
          ))}
        </div>
      )}

      {clip.type === 'image' && clip.mediaUrl && (
        <div className="absolute inset-0 flex overflow-hidden pointer-events-none select-none">
          {Array.from({ length: tileCount }).map((_, i) => (
            // eslint-disable-next-line @next/next/no-img-element -- user media served by the API
            <img
              key={i}
              src={resolveMediaUrl(clip.mediaUrl)}
              alt=""
              className="h-full object-cover shrink-0 border-r border-black/50"
              style={{ width: `${TILE_WIDTH}px` }}
              draggable={false}
            />
          ))}
        </div>
      )}

      {clip.type === 'audio' && <ClipWaveform clip={clip} width={width} />}

      {clip.type === 'text' && (
        <div className="absolute inset-0 bg-gradient-to-r from-purple-950/90 to-indigo-950/90 pointer-events-none flex items-center px-4">
          <span className="text-[10px] text-purple-200 truncate">{clip.text?.content ?? clip.name}</span>
        </div>
      )}

      {!isLocked && (
        <>
          <div onMouseDown={onTrimLeftStart} className={`${handleClass} left-0`} title="Trim start">
            <div className="w-0.5 h-3.5 bg-black/70 rounded-full" />
          </div>
          <div onMouseDown={onTrimRightStart} className={`${handleClass} right-0`} title="Trim end">
            <div className="w-0.5 h-3.5 bg-black/70 rounded-full" />
          </div>
        </>
      )}
    </div>
  );
}

export const TimelineClip = memo(TimelineClipBase);
