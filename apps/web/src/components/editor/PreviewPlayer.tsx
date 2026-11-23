'use client';

import React, { useRef, useEffect, useState } from 'react';
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  Maximize2,
  Minimize2,
  AlertTriangle,
} from 'lucide-react';
import { Button } from '../ui/button';
import { useEditorStore } from '../../stores/editor.store';
import { formatTimecode } from '@ai-video-studio/timeline-engine';
import { Clip } from '@ai-video-studio/video-schema';
import { resolveMediaUrl } from '../../lib/media';

interface VideoClipItemProps {
  clip: Clip;
  timelineCurrentTime: number;
  isPlaying: boolean;
  isMuted: boolean;
  clipStyle: React.CSSProperties;
  effectiveDuration: number;
}

function VideoClipItem({
  clip,
  timelineCurrentTime,
  isPlaying,
  isMuted,
  clipStyle,
  effectiveDuration,
}: VideoClipItemProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [hasError, setHasError] = useState(false);
  const [isReady, setIsReady] = useState(false);
  const mediaUrl = resolveMediaUrl(clip.mediaUrl);
  const speed = clip.audio?.speed || 1;
  const sourceStart = clip.sourceStart || 0;
  const targetTime = Math.max(0, (timelineCurrentTime - clip.start) * speed + sourceStart);

  // Sync seek position
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    if (!isPlaying) {
      // When paused, seek immediately to targetTime so scrubbing or playhead jumps show frame
      if (Math.abs(video.currentTime - targetTime) > 0.04) {
        video.currentTime = targetTime;
      }
    } else {
      // When playing, allow video to play natively without jitter; only correct significant drift (> 0.35s)
      if (Math.abs(video.currentTime - targetTime) > 0.35) {
        video.currentTime = targetTime;
      }
    }
  }, [targetTime, isPlaying, isReady]);

  // Sync play/pause state
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    video.playbackRate = speed;
    video.volume =
      isMuted || clip.audio?.muted ? 0 : Math.min(1, Math.max(0, clip.audio?.volume ?? 1));

    if (isPlaying) {
      if (Math.abs(video.currentTime - targetTime) > 0.15) {
        video.currentTime = targetTime;
      }
      const playPromise = video.play();
      if (playPromise !== undefined) {
        playPromise.catch((err) => {
          console.warn('Video playback notice:', err);
        });
      }
    } else {
      video.pause();
    }
  }, [isPlaying, speed, isMuted, clip.audio?.muted, clip.audio?.volume]);

  if (hasError) {
    return (
      <div
        className="absolute inset-0 flex flex-col items-center justify-center bg-gray-900/90 text-red-400 p-4 text-center pointer-events-none"
        style={clipStyle}
      >
        <AlertTriangle className="w-8 h-8 mb-2" />
        <span className="text-xs font-semibold">Video format or source unavailable</span>
        <span className="text-[10px] text-gray-400 mt-1 truncate max-w-xs">{clip.name}</span>
      </div>
    );
  }

  return (
    <div
      className="absolute inset-0 flex items-center justify-center overflow-hidden pointer-events-none"
      style={clipStyle}
    >
      <video
        ref={videoRef}
        src={mediaUrl}
        playsInline
        preload="auto"
        crossOrigin="anonymous"
        className="w-full h-full object-cover"
        muted={isMuted || clip.audio?.muted}
        onLoadedMetadata={(e) => {
          const v = e.currentTarget;
          if (v && Math.abs(v.currentTime - targetTime) > 0.04) {
            v.currentTime = targetTime;
          }
        }}
        onLoadedData={() => {
          setIsReady(true);
          if (videoRef.current && Math.abs(videoRef.current.currentTime - targetTime) > 0.04) {
            videoRef.current.currentTime = targetTime;
          }
        }}
        onCanPlay={() => {
          setIsReady(true);
        }}
        onError={(e) => {
          console.error('Video element error on url:', mediaUrl, e);
          setHasError(true);
        }}
        onEnded={() => {
          if (clip.start + clip.duration >= effectiveDuration - 0.1) {
            useEditorStore.getState().setCurrentTime(effectiveDuration, true);
            useEditorStore.getState().setIsPlaying(false);
          }
        }}
      />
    </div>
  );
}

interface AudioClipItemProps {
  clip: Clip;
  timelineCurrentTime: number;
  isPlaying: boolean;
  isMuted: boolean;
}

function AudioClipItem({ clip, timelineCurrentTime, isPlaying, isMuted }: AudioClipItemProps) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [isReady, setIsReady] = useState(false);
  const mediaUrl = resolveMediaUrl(clip.mediaUrl);
  const speed = clip.audio?.speed || 1;
  const sourceStart = clip.sourceStart || 0;
  const targetTime = Math.max(0, (timelineCurrentTime - clip.start) * speed + sourceStart);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    if (!isPlaying) {
      if (Math.abs(audio.currentTime - targetTime) > 0.04) {
        audio.currentTime = targetTime;
      }
    } else {
      if (Math.abs(audio.currentTime - targetTime) > 0.35) {
        audio.currentTime = targetTime;
      }
    }
  }, [targetTime, isPlaying, isReady]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    audio.playbackRate = speed;
    audio.volume =
      isMuted || clip.audio?.muted ? 0 : Math.min(1, Math.max(0, clip.audio?.volume ?? 1));

    if (isPlaying) {
      if (Math.abs(audio.currentTime - targetTime) > 0.15) {
        audio.currentTime = targetTime;
      }
      audio.play().catch(() => {});
    } else {
      audio.pause();
    }
  }, [isPlaying, speed, isMuted, clip.audio?.muted, clip.audio?.volume]);

  if (!mediaUrl) return null;

  return (
    <audio
      ref={audioRef}
      src={mediaUrl}
      preload="auto"
      crossOrigin="anonymous"
      onCanPlay={() => setIsReady(true)}
      onLoadedData={() => {
        setIsReady(true);
        if (audioRef.current) {
          audioRef.current.currentTime = targetTime;
        }
      }}
    />
  );
}

export function PreviewPlayer() {
  const {
    timeline,
    currentTime,
    setCurrentTime,
    isPlaying,
    setIsPlaying,
    togglePlayPause,
    aspectRatio,
  } = useEditorStore();

  const containerRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [canvasDimensions, setCanvasDimensions] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });

  const width = timeline?.width || 1920;
  const height = timeline?.height || 1080;
  const canvasAspectRatio = `${width} / ${height}`;

  // Dynamically compute canvas dimensions based on container size and target aspect ratio
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;

    const updateDimensions = () => {
      const containerWidth = el.clientWidth - 32;
      const containerHeight = el.clientHeight - 32;
      if (containerWidth <= 0 || containerHeight <= 0) return;

      const targetAspect = width / height;
      let w = containerWidth;
      let h = w / targetAspect;

      if (h > containerHeight) {
        h = containerHeight;
        w = h * targetAspect;
      }

      setCanvasDimensions({
        width: Math.floor(w),
        height: Math.floor(h),
      });
    };

    updateDimensions();

    const resizeObserver = new ResizeObserver(updateDimensions);
    resizeObserver.observe(el);

    return () => resizeObserver.disconnect();
  }, [width, height]);

  // Calculate effective end time of clips or fallback to timeline duration
  let maxClipEnd = 0;
  if (timeline) {
    timeline.tracks.forEach((track) => {
      if (!track.isVisible) return;
      track.clips.forEach((clip) => {
        const clipEnd = clip.start + clip.duration;
        if (clipEnd > maxClipEnd) maxClipEnd = clipEnd;
      });
    });
  }
  const effectiveDuration = maxClipEnd > 0 ? maxClipEnd : (timeline?.duration || 30);

  // Smooth continuous playback timer loop
  useEffect(() => {
    if (!isPlaying) return;

    let animationFrameId: number;
    let lastTimestamp: number = performance.now();

    const loop = (timestamp: number) => {
      const deltaSeconds = (timestamp - lastTimestamp) / 1000;
      lastTimestamp = timestamp;

      const current = useEditorStore.getState().currentTime;
      const nextTime = current + deltaSeconds;

      if (nextTime >= effectiveDuration) {
        useEditorStore.getState().setCurrentTime(effectiveDuration, true);
        useEditorStore.getState().setIsPlaying(false);
      } else {
        useEditorStore.getState().setCurrentTime(nextTime, false);
        animationFrameId = requestAnimationFrame(loop);
      }
    };

    animationFrameId = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(animationFrameId);
    };
  }, [isPlaying, effectiveDuration]);

  // Spacebar play/pause shortcut
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        togglePlayPause();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [togglePlayPause]);

  const toggleFullscreen = () => {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) {
      containerRef.current.requestFullscreen?.();
      setIsFullscreen(true);
    } else {
      document.exitFullscreen?.();
      setIsFullscreen(false);
    }
  };

  const fps = timeline?.fps || 30;
  const formattedCurrentTime = formatTimecode(currentTime, fps, true);
  const formattedDuration = formatTimecode(effectiveDuration, fps, false);

  // Determine active clips at the current playhead
  const activeClips: { clip: Clip; trackIndex: number }[] = [];
  const activeAudioClips: Clip[] = [];

  if (timeline) {
    timeline.tracks.forEach((track) => {
      if (!track.isVisible) return;
      track.clips.forEach((clip) => {
        if (currentTime >= clip.start && currentTime < clip.start + clip.duration) {
          if (clip.type === 'audio') {
            activeAudioClips.push(clip);
          } else {
            activeClips.push({ clip, trackIndex: track.index });
          }
        }
      });
    });
  }

  return (
    <div
      ref={containerRef}
      className="flex-1 h-full flex flex-col bg-[#070A0F] relative overflow-hidden select-none"
    >
      {/* Background Audio Elements */}
      {activeAudioClips.map((clip) => (
        <AudioClipItem
          key={clip.id}
          clip={clip}
          timelineCurrentTime={currentTime}
          isPlaying={isPlaying}
          isMuted={isMuted}
        />
      ))}

      {/* Viewport Canvas Container */}
      <div ref={viewportRef} className="flex-1 flex items-center justify-center p-4 min-h-0">
        <div
          onClick={togglePlayPause}
          className="relative bg-black rounded-lg shadow-2xl border border-gray-800/80 overflow-hidden flex items-center justify-center transition-all cursor-pointer"
          style={{
            width: canvasDimensions.width > 0 ? `${canvasDimensions.width}px` : '100%',
            height: canvasDimensions.height > 0 ? `${canvasDimensions.height}px` : '100%',
            maxWidth: '100%',
            maxHeight: '100%',
            aspectRatio: canvasAspectRatio,
          }}
        >
          {/* Active Visual Clips Layer */}
          {activeClips.map(({ clip }) => {
            const transform = clip.transform || {
              x: 0,
              y: 0,
              scale: 1,
              rotation: 0,
              opacity: 1,
            };

            // Build filter string from clip.effects
            const filterStrings: string[] = [];
            if (clip.effects && clip.effects.length > 0) {
              clip.effects.forEach((eff) => {
                if (!eff.enabled) return;
                if (eff.type === 'brightness') filterStrings.push(`brightness(${eff.value})`);
                if (eff.type === 'contrast') filterStrings.push(`contrast(${eff.value})`);
                if (eff.type === 'saturation') filterStrings.push(`saturate(${eff.value})`);
                if (eff.type === 'blur') filterStrings.push(`blur(${eff.value}px)`);
                if (eff.type === 'grayscale') filterStrings.push(`grayscale(${eff.value})`);
                if (eff.type === 'sepia') filterStrings.push(`sepia(${eff.value})`);
              });
            }
            const filterStyle = filterStrings.join(' ') || undefined;

            const clipStyle: React.CSSProperties = {
              transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.scale}) rotate(${transform.rotation}deg)`,
              opacity: transform.opacity,
              filter: filterStyle,
              zIndex: transform.zIndex || 1,
            };

            // Video Clip
            if (clip.type === 'video') {
              if (clip.mediaUrl) {
                return (
                  <VideoClipItem
                    key={clip.id}
                    clip={clip}
                    timelineCurrentTime={currentTime}
                    isPlaying={isPlaying}
                    isMuted={isMuted}
                    clipStyle={clipStyle}
                    effectiveDuration={effectiveDuration}
                  />
                );
              }

              return (
                <div
                  key={clip.id}
                  className="w-full h-full bg-gradient-to-tr from-blue-900/60 via-indigo-900/40 to-gray-900 flex flex-col items-center justify-center p-4 text-center pointer-events-none"
                  style={clipStyle}
                >
                  <div className="text-sm font-semibold text-white/90">{clip.name}</div>
                  <div className="text-[11px] text-blue-300/80 mt-1 font-mono">
                    {(currentTime - clip.start).toFixed(2)}s / {clip.duration.toFixed(2)}s
                  </div>
                </div>
              );
            }

            // Image Clip
            if (clip.type === 'image') {
              const imgUrl = resolveMediaUrl(clip.mediaUrl);
              return (
                <div
                  key={clip.id}
                  className="absolute inset-0 flex items-center justify-center overflow-hidden pointer-events-none"
                  style={clipStyle}
                >
                  {imgUrl ? (
                    <img src={imgUrl} alt={clip.name} className="w-full h-full object-cover" />
                  ) : (
                    <div className="text-xs text-gray-400">{clip.name}</div>
                  )}
                </div>
              );
            }

            // Text Clip Layer
            if (clip.type === 'text' && clip.text) {
              const textConf = clip.text;
              return (
                <div
                  key={clip.id}
                  className="absolute inset-0 flex items-center justify-center pointer-events-none"
                  style={clipStyle}
                >
                  <div
                    style={{
                      fontFamily: textConf.fontFamily,
                      fontSize: `${textConf.fontSize * (height / 1080)}px`,
                      fontWeight: textConf.fontWeight as any,
                      color: textConf.color,
                      backgroundColor: textConf.backgroundColor || 'transparent',
                      textAlign: textConf.textAlign as any,
                      padding: `${textConf.padding || 8}px`,
                      borderRadius: `${textConf.borderRadius || 4}px`,
                      textShadow: textConf.shadowBlur
                        ? `${textConf.shadowOffsetX}px ${textConf.shadowOffsetY}px ${textConf.shadowBlur}px ${textConf.shadowColor || 'rgba(0,0,0,0.8)'}`
                        : undefined,
                    }}
                  >
                    {textConf.content}
                  </div>
                </div>
              );
            }

            return null;
          })}

          {/* Empty Canvas Indicator */}
          {activeClips.length === 0 && (
            <div className="text-center text-gray-600 select-none pointer-events-none p-6">
              <div className="text-xs font-medium tracking-wide">CANVAS PREVIEW</div>
              <div className="text-[10px] text-gray-500 mt-1 font-mono">
                {width} × {height} • {aspectRatio}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Center Playback Controls Bar */}
      <div className="h-12 border-t border-gray-800 bg-gray-950/90 px-6 flex items-center justify-between z-20">
        {/* Left: Timecode Display */}
        <div className="flex items-center space-x-2 font-mono text-xs text-gray-300">
          <span className="text-white font-semibold">{formattedCurrentTime}</span>
          <span className="text-gray-600">/</span>
          <span className="text-gray-400">{formattedDuration}</span>
        </div>

        {/* Center: Play/Pause/Skip Controls */}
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
            className="w-9 h-9 rounded-full bg-blue-600 hover:bg-blue-500 text-white flex items-center justify-center shadow-lg shadow-blue-600/30"
            title="Play / Pause (Space)"
          >
            {isPlaying ? (
              <Pause className="w-4 h-4 fill-current" />
            ) : (
              <Play className="w-4 h-4 ml-0.5 fill-current" />
            )}
          </Button>

          <Button
            onClick={() => setCurrentTime(effectiveDuration, true)}
            variant="ghost"
            size="iconSm"
            title="End"
            className="text-gray-400 hover:text-white"
          >
            <SkipForward className="w-4 h-4" />
          </Button>
        </div>

        {/* Right: Mute & Fullscreen Toggles */}
        <div className="flex items-center space-x-2">
          <Button
            onClick={() => setIsMuted(!isMuted)}
            variant="ghost"
            size="iconSm"
            title={isMuted ? 'Unmute' : 'Mute'}
            className="text-gray-400 hover:text-white"
          >
            {isMuted ? <VolumeX className="w-4 h-4 text-red-400" /> : <Volume2 className="w-4 h-4" />}
          </Button>

          <Button
            onClick={toggleFullscreen}
            variant="ghost"
            size="iconSm"
            title="Toggle Fullscreen"
            className="text-gray-400 hover:text-white"
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </Button>
        </div>
      </div>
    </div>
  );
}
