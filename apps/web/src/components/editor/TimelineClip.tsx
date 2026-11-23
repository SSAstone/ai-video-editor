'use client';

import React, { useRef, useState, useEffect } from 'react';
import { Clip } from '@ai-video-studio/video-schema';
import { useEditorStore } from '../../stores/editor.store';
import { MoveClipCommand, TrimClipCommand } from '@ai-video-studio/timeline-engine';
import { Film, Music, Type } from 'lucide-react';
import { resolveMediaUrl } from '../../lib/media';
import { getVideoThumbnails } from '../../lib/thumbnail-generator';

interface TimelineClipProps {
  clip: Clip;
  trackId: string;
  zoom: number; // pixels per second
  isLocked: boolean;
}

export function TimelineClip({ clip, trackId, zoom, isLocked }: TimelineClipProps) {
  const { selectedClipId, selectClip, dispatchCommand } = useEditorStore();
  const isSelected = selectedClipId === clip.id;

  const [isDragging, setIsDragging] = useState(false);
  const dragStartXRef = useRef(0);
  const clipStartRef = useRef(0);

  const left = clip.start * zoom;
  const width = Math.max(clip.duration * zoom, 16);

  // Filmstrip thumbnails for video clip
  const [thumbnails, setThumbnails] = useState<string[]>([]);
  const tileWidth = 60;
  const tileCount = Math.max(1, Math.ceil(width / tileWidth));

  useEffect(() => {
    let isMounted = true;
    if (clip.type === 'video' && clip.mediaUrl) {
      const resolved = resolveMediaUrl(clip.mediaUrl);
      const count = Math.min(10, Math.max(2, Math.ceil(width / tileWidth)));
      getVideoThumbnails(resolved, count, clip.sourceStart || 0, clip.duration).then((frames) => {
        if (isMounted && frames && frames.length > 0) {
          setThumbnails(frames);
        }
      });
    }
    return () => {
      isMounted = false;
    };
  }, [clip.mediaUrl, clip.type, clip.sourceStart, clip.duration, width]);

  // Background styling & border colors
  const borderClass = isSelected
    ? 'border-2 border-amber-400 ring-2 ring-amber-400/40'
    : 'border border-amber-500/60 hover:border-amber-400/80';

  // Handle Drag to Move along timeline
  const handleMouseDown = (e: React.MouseEvent) => {
    if (isLocked) return;
    e.stopPropagation();
    selectClip(clip.id, trackId);

    dragStartXRef.current = e.clientX;
    clipStartRef.current = clip.start;
    setIsDragging(true);

    const handleMouseMove = (moveEvent: MouseEvent) => {
      const deltaX = moveEvent.clientX - dragStartXRef.current;
      const deltaSeconds = deltaX / zoom;
      const proposedStart = Math.max(0, clipStartRef.current + deltaSeconds);

      // Optimistic update position
      const elem = document.getElementById(`clip-${clip.id}`);
      if (elem) {
        elem.style.left = `${proposedStart * zoom}px`;
      }
    };

    const handleMouseUp = (upEvent: MouseEvent) => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
      setIsDragging(false);

      const deltaX = upEvent.clientX - dragStartXRef.current;
      const deltaSeconds = deltaX / zoom;
      const finalStart = Math.max(0, Math.round((clipStartRef.current + deltaSeconds) * 100) / 100);

      if (Math.abs(finalStart - clip.start) > 0.02) {
        dispatchCommand(new MoveClipCommand(clip.id, trackId, finalStart));
      }
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
  };

  // Handle Trim Left (In-Point)
  const handleTrimLeft = (e: React.MouseEvent) => {
    if (isLocked) return;
    e.stopPropagation();
    const startX = e.clientX;
    const initialStart = clip.start;
    const initialDuration = clip.duration;
    const initialSourceStart = clip.sourceStart;

    const onMove = (moveEvt: MouseEvent) => {
      const deltaSeconds = (moveEvt.clientX - startX) / zoom;
      const newStart = Math.max(0, initialStart + deltaSeconds);
      const newDuration = Math.max(0.1, initialDuration - deltaSeconds);
      const elem = document.getElementById(`clip-${clip.id}`);
      if (elem) {
        elem.style.left = `${newStart * zoom}px`;
        elem.style.width = `${newDuration * zoom}px`;
      }
    };

    const onUp = (upEvt: MouseEvent) => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      const deltaSeconds = (upEvt.clientX - startX) / zoom;
      const newStart = Math.max(0, Math.round((initialStart + deltaSeconds) * 100) / 100);
      const newDuration = Math.max(0.1, Math.round((initialDuration - deltaSeconds) * 100) / 100);
      const newSourceStart = Math.max(0, Math.round((initialSourceStart + deltaSeconds) * 100) / 100);

      dispatchCommand(new TrimClipCommand(clip.id, newStart, newDuration, newSourceStart));
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  // Handle Trim Right (Out-Point)
  const handleTrimRight = (e: React.MouseEvent) => {
    if (isLocked) return;
    e.stopPropagation();
    const startX = e.clientX;
    const initialDuration = clip.duration;

    const onMove = (moveEvt: MouseEvent) => {
      const deltaSeconds = (moveEvt.clientX - startX) / zoom;
      const newDuration = Math.max(0.1, initialDuration + deltaSeconds);
      const elem = document.getElementById(`clip-${clip.id}`);
      if (elem) {
        elem.style.width = `${newDuration * zoom}px`;
      }
    };

    const onUp = (upEvt: MouseEvent) => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      const deltaSeconds = (upEvt.clientX - startX) / zoom;
      const newDuration = Math.max(0.1, Math.round((initialDuration + deltaSeconds) * 100) / 100);

      dispatchCommand(new TrimClipCommand(clip.id, clip.start, newDuration, clip.sourceStart));
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  return (
    <div
      id={`clip-${clip.id}`}
      onMouseDown={handleMouseDown}
      style={{
        left: `${left}px`,
        width: `${width}px`,
      }}
      className={`group absolute top-1 bottom-1 rounded-md ${borderClass} bg-gray-950 overflow-hidden cursor-grab active:cursor-grabbing select-none shadow-md z-10 transition-shadow ${isDragging ? 'opacity-85 shadow-xl' : ''
        }`}
    >
      {/* Filmstrip Background for Video */}
      {clip.type === 'video' && thumbnails.length > 0 && (
        <div className="absolute inset-0 flex overflow-hidden pointer-events-none select-none">
          {Array.from({ length: tileCount }).map((_, i) => {
            const frameSrc = thumbnails[i % thumbnails.length];
            return (
              <img
                key={i}
                src={frameSrc}
                alt=""
                className="h-full object-cover shrink-0 border-r border-black/50"
                style={{ width: `${tileWidth}px` }}
                draggable={false}
              />
            );
          })}
        </div>
      )}

      {/* Filmstrip Background for Image */}
      {clip.type === 'image' && clip.mediaUrl && (
        <div className="absolute inset-0 flex overflow-hidden pointer-events-none select-none">
          {Array.from({ length: tileCount }).map((_, i) => (
            <img
              key={i}
              src={resolveMediaUrl(clip.mediaUrl)}
              alt=""
              className="h-full object-cover shrink-0 border-r border-black/50"
              style={{ width: `${tileWidth}px` }}
              draggable={false}
            />
          ))}
        </div>
      )}

      {/* Audio Waveform Placeholder Pattern */}
      {clip.type === 'audio' && (
        <div className="absolute inset-0 bg-emerald-950/80 flex items-center justify-around px-2 pointer-events-none">
          {Array.from({ length: Math.min(60, Math.max(8, Math.floor(width / 6))) }).map((_, i) => (
            <div
              key={i}
              className="w-0.5 bg-emerald-400/60 rounded-full"
              style={{ height: `${20 + ((i * 17) % 65)}%` }}
            />
          ))}
        </div>
      )}

      {/* Text / Subtitle Background */}
      {clip.type === 'text' && (
        <div className="absolute inset-0 bg-gradient-to-r from-purple-950/90 to-indigo-950/90 pointer-events-none" />
      )}

      {/* Left Trim Handle */}
      {!isLocked && (
        <div
          onMouseDown={handleTrimLeft}
          className={`absolute left-0 top-0 bottom-0 w-3 cursor-ew-resize flex items-center justify-center z-20 transition-all ${isSelected
              ? 'bg-amber-400 opacity-100 shadow-md'
              : 'bg-amber-400/60 hover:bg-amber-400 opacity-0 group-hover:opacity-100'
            }`}
          title="Trim Start"
        >
          <div className="w-0.5 h-3.5 bg-black/70 rounded-full" />
        </div>
      )}

      {/* Floating Clip Header Badge with Name & Duration */}
      {/* <div className="absolute top-1 left-3.5 z-20 flex items-center space-x-1.5 px-1.5 py-0.5 rounded bg-black/75 backdrop-blur-sm pointer-events-none text-white max-w-[calc(100%-28px)] shadow">
        {clip.type === 'video' && <Film className="w-2.5 h-2.5 text-amber-400 shrink-0" />}
        {clip.type === 'audio' && <Music className="w-2.5 h-2.5 text-emerald-400 shrink-0" />}
        {clip.type === 'text' && <Type className="w-2.5 h-2.5 text-purple-400 shrink-0" />}
        <span className="text-[10px] font-medium truncate text-gray-100">{clip.name}</span>
        <span className="text-[9px] text-gray-300 font-mono hidden sm:inline">
          {clip.duration.toFixed(1)}s
        </span>
      </div> */}

      {/* Right Trim Handle */}
      {!isLocked && (
        <div
          onMouseDown={handleTrimRight}
          className={`absolute right-0 top-0 bottom-0 w-3 cursor-ew-resize flex items-center justify-center z-20 transition-all ${isSelected
              ? 'bg-amber-400 opacity-100 shadow-md'
              : 'bg-amber-400/60 hover:bg-amber-400 opacity-0 group-hover:opacity-100'
            }`}
          title="Trim End"
        >
          <div className="w-0.5 h-3.5 bg-black/70 rounded-full" />
        </div>
      )}
    </div>
  );
}


