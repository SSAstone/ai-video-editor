'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Play, Pause, SkipBack, SkipForward, Volume2, VolumeX, Maximize2, Minimize2 } from 'lucide-react';
import { formatTimecode } from '@ai-video-studio/timeline-engine';
import type { Clip } from '@ai-video-studio/video-schema';
import { Button } from '../ui/button';
import { useEditorStore } from '../../stores/editor.store';
import { getPlayableDuration } from '../../lib/timeline-utils';
import { usePlaybackLoop } from '../../hooks/usePlaybackLoop';
import { ClipLayer } from './preview/ClipLayer';
import { AudioClipElement } from './preview/MediaElements';

interface ActiveClip {
  clip: Clip;
  trackIndex: number;
  trackMuted: boolean;
}

export function PreviewPlayer() {
  const timeline = useEditorStore((s) => s.timeline);
  const currentTime = useEditorStore((s) => s.currentTime);
  const isPlaying = useEditorStore((s) => s.isPlaying);
  const aspectRatio = useEditorStore((s) => s.aspectRatio);
  const setCurrentTime = useEditorStore((s) => s.setCurrentTime);
  const togglePlayPause = useEditorStore((s) => s.togglePlayPause);

  const containerRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [canvas, setCanvas] = useState({ width: 0, height: 0 });

  const width = timeline?.width || 1920;
  const height = timeline?.height || 1080;
  const fps = timeline?.fps || 30;
  const playableDuration = useMemo(() => (timeline ? getPlayableDuration(timeline) : 0), [timeline]);

  // Fit the canvas into the available area while keeping the project's aspect ratio
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const update = () => {
      const availW = el.clientWidth - 32;
      const availH = el.clientHeight - 32;
      if (availW <= 0 || availH <= 0) return;
      const aspect = width / height;
      let w = availW;
      let h = w / aspect;
      if (h > availH) {
        h = availH;
        w = h * aspect;
      }
      setCanvas({ width: Math.floor(w), height: Math.floor(h) });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [width, height]);

  useEffect(() => {
    const onChange = () => setIsFullscreen(document.fullscreenElement === containerRef.current);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  usePlaybackLoop(isPlaying, playableDuration);

  const { visual, audio } = useMemo(() => {
    const visualClips: ActiveClip[] = [];
    const audioClips: ActiveClip[] = [];
    if (timeline) {
      for (const track of timeline.tracks) {
        if (!track.isVisible) continue;
        for (const clip of track.clips) {
          if (currentTime < clip.start || currentTime >= clip.start + clip.duration) continue;
          const entry = { clip, trackIndex: track.index, trackMuted: track.isMuted };
          if (clip.type === 'audio') audioClips.push(entry);
          else visualClips.push(entry);
        }
      }
    }
    return { visual: visualClips, audio: audioClips };
  }, [timeline, currentTime]);

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) void containerRef.current?.requestFullscreen?.();
    else void document.exitFullscreen?.();
  };

  const previewScale = canvas.width > 0 ? canvas.width / width : 1;

  return (
    <div ref={containerRef} className="flex-1 h-full flex flex-col bg-[#070A0F] relative overflow-hidden select-none">
      {audio.map(({ clip, trackMuted }) => (
        <AudioClipElement
          key={clip.id}
          clip={clip}
          timelineTime={currentTime}
          isPlaying={isPlaying}
          silenced={isMuted || trackMuted}
        />
      ))}

      <div ref={viewportRef} className="flex-1 flex items-center justify-center p-4 min-h-0">
        <div
          onClick={togglePlayPause}
          className="relative overflow-hidden bg-black rounded-lg shadow-2xl border border-gray-800/80 flex items-center justify-center cursor-pointer"
          style={{
            width: canvas.width > 0 ? `${canvas.width}px` : '100%',
            height: canvas.height > 0 ? `${canvas.height}px` : '100%',
            backgroundColor: timeline?.backgroundColor,
          }}
        >
          {visual.map(({ clip, trackIndex, trackMuted }) => (
            <ClipLayer
              key={clip.id}
              clip={clip}
              trackIndex={trackIndex}
              timelineTime={currentTime}
              isPlaying={isPlaying}
              silenced={isMuted || trackMuted}
              previewScale={previewScale}
              canvasHeight={canvas.height}
            />
          ))}

          {visual.length === 0 && (
            <div className="text-center text-gray-600 select-none pointer-events-none p-6">
              <div className="text-xs font-medium tracking-wide">
                {playableDuration > 0 ? 'NO CLIP AT PLAYHEAD' : 'EMPTY TIMELINE'}
              </div>
              <div className="text-[10px] text-gray-500 mt-1 font-mono">
                {width} × {height} • {aspectRatio}
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="h-12 border-t border-gray-800 bg-gray-950/90 px-6 flex items-center justify-between z-20">
        <div className="flex items-center space-x-2 font-mono text-xs text-gray-300">
          <span className="text-white font-semibold">{formatTimecode(currentTime, fps, true)}</span>
          <span className="text-gray-600">/</span>
          <span className="text-gray-400">{formatTimecode(playableDuration, fps, false)}</span>
        </div>

        <div className="flex items-center space-x-3">
          <Button
            onClick={() => setCurrentTime(0, true)}
            variant="ghost"
            size="iconSm"
            title="Beginning (Home)"
            className="text-gray-400 hover:text-white"
          >
            <SkipBack className="w-4 h-4" />
          </Button>
          <Button
            onClick={togglePlayPause}
            disabled={playableDuration <= 0}
            className="w-9 h-9 rounded-full bg-blue-600 hover:bg-blue-500 text-white flex items-center justify-center shadow-lg shadow-blue-600/30 disabled:opacity-40"
            title="Play / Pause (Space)"
          >
            {isPlaying ? <Pause className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 ml-0.5 fill-current" />}
          </Button>
          <Button
            onClick={() => setCurrentTime(playableDuration, true)}
            variant="ghost"
            size="iconSm"
            title="End"
            className="text-gray-400 hover:text-white"
          >
            <SkipForward className="w-4 h-4" />
          </Button>
        </div>

        <div className="flex items-center space-x-2">
          <Button
            onClick={() => setIsMuted((m) => !m)}
            variant="ghost"
            size="iconSm"
            title={isMuted ? 'Unmute preview' : 'Mute preview'}
            className="text-gray-400 hover:text-white"
          >
            {isMuted ? <VolumeX className="w-4 h-4 text-red-400" /> : <Volume2 className="w-4 h-4" />}
          </Button>
          <Button
            onClick={toggleFullscreen}
            variant="ghost"
            size="iconSm"
            title="Toggle fullscreen"
            className="text-gray-400 hover:text-white"
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </Button>
        </div>
      </div>
    </div>
  );
}
