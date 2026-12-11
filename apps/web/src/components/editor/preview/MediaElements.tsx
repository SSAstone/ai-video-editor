'use client';

import React, { useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import type { Clip } from '@ai-video-studio/video-schema';
import { resolveMediaUrl } from '../../../lib/media';
import { useMediaSync } from '../../../hooks/useMediaSync';

interface MediaItemProps {
  clip: Clip;
  timelineTime: number;
  isPlaying: boolean;
  /** true when the player or the clip's track is muted */
  silenced: boolean;
}

export function VideoClipElement({ clip, timelineTime, isPlaying, silenced }: MediaItemProps) {
  const { ref, syncToTarget } = useMediaSync<HTMLVideoElement>({ clip, timelineTime, isPlaying, silenced });
  const [hasError, setHasError] = useState(false);
  const url = resolveMediaUrl(clip.mediaUrl);

  if (hasError) {
    return (
      <div className="absolute inset-0 flex flex-col items-center justify-center bg-gray-900/90 text-red-400 p-4 text-center">
        <AlertTriangle className="w-8 h-8 mb-2" />
        <span className="text-xs font-semibold">Video source unavailable</span>
        <span className="text-[10px] text-gray-400 mt-1 truncate max-w-xs">{clip.name}</span>
      </div>
    );
  }

  return (
    <video
      ref={ref}
      src={url}
      playsInline
      preload="auto"
      className="w-full h-full object-contain"
      onLoadedMetadata={syncToTarget}
      onLoadedData={syncToTarget}
      onError={() => setHasError(true)}
    />
  );
}

export function AudioClipElement({ clip, timelineTime, isPlaying, silenced }: MediaItemProps) {
  const { ref, syncToTarget } = useMediaSync<HTMLAudioElement>({ clip, timelineTime, isPlaying, silenced });
  const url = resolveMediaUrl(clip.mediaUrl);
  if (!url) return null;
  return <audio ref={ref} src={url} preload="auto" onLoadedData={syncToTarget} />;
}
