'use client';

import React, { useMemo } from 'react';
import type { Clip } from '@ai-video-studio/video-schema';
import { useMediaStore } from '../../stores/media.store';

interface ClipWaveformProps {
  clip: Clip;
  width: number;
}

const BAR_PX = 3;
const MAX_BARS = 240;

/** Real waveform from the media worker's peaks. Without peaks it renders a plain bar (never fake data). */
export function ClipWaveform({ clip, width }: ClipWaveformProps) {
  const asset = useMediaStore((s) => (clip.mediaId ? s.items.find((i) => i.id === clip.mediaId) : undefined));
  const peaks = asset?.metadata?.waveformPeaks;
  const assetDuration = asset?.metadata?.duration;

  const bars = useMemo(() => {
    if (!peaks || peaks.length === 0 || !assetDuration) return null;
    const speed = clip.audio?.speed || 1;
    const from = Math.floor((clip.sourceStart / assetDuration) * peaks.length);
    const to = Math.ceil(((clip.sourceStart + clip.duration * speed) / assetDuration) * peaks.length);
    const slice = peaks.slice(Math.max(0, from), Math.min(peaks.length, Math.max(to, from + 1)));
    if (slice.length === 0) return null;
    const count = Math.min(MAX_BARS, Math.max(1, Math.floor(width / BAR_PX)), slice.length);
    const out: number[] = [];
    for (let i = 0; i < count; i++) {
      const a = Math.floor((i / count) * slice.length);
      const b = Math.max(a + 1, Math.floor(((i + 1) / count) * slice.length));
      out.push(Math.max(...slice.slice(a, b)));
    }
    return out;
  }, [peaks, assetDuration, clip.sourceStart, clip.duration, clip.audio?.speed, width]);

  return (
    <div className="absolute inset-0 bg-emerald-950/80 flex items-center gap-px px-3 pointer-events-none">
      {bars ? (
        bars.map((peak, i) => (
          <div
            key={i}
            className="flex-1 bg-emerald-400/70 rounded-full min-w-px"
            style={{ height: `${Math.max(4, Math.min(100, peak * 100))}%` }}
          />
        ))
      ) : (
        <div className="w-full h-0.5 bg-emerald-500/40 rounded-full" />
      )}
    </div>
  );
}
