'use client';

import React from 'react';
import type { Clip } from '@ai-video-studio/video-schema';
import { resolveMediaUrl } from '../../../lib/media';
import { effectsToCssFilter, vignetteStrength } from '../../../lib/effects-catalog';
import { transitionOpacity } from '../../../lib/transitions-catalog';
import { VideoClipElement } from './MediaElements';

interface ClipLayerProps {
  clip: Clip;
  trackIndex: number;
  timelineTime: number;
  isPlaying: boolean;
  silenced: boolean;
  /** canvas pixels per timeline pixel (preview width / timeline width) */
  previewScale: number;
  /** canvas height in screen pixels (text sizes are defined for a 1080px high canvas) */
  canvasHeight: number;
}

/** One visual clip (video / image / text) positioned with the same conventions as the renderer. */
export function ClipLayer({ clip, trackIndex, timelineTime, isPlaying, silenced, previewScale, canvasHeight }: ClipLayerProps) {
  const t = clip.transform;
  const fade = transitionOpacity(clip, timelineTime);
  const vignette = vignetteStrength(clip.effects);

  const style: React.CSSProperties = {
    transform: `translate(${t.x * previewScale}px, ${t.y * previewScale}px) rotate(${t.rotation}deg) scale(${t.scale * (t.scaleX ?? 1)}, ${t.scale * (t.scaleY ?? 1)})`,
    opacity: t.opacity * fade,
    filter: effectsToCssFilter(clip.effects),
    // same stacking rule as the renderer: zIndex first, then track order
    zIndex: t.zIndex * 1000 + trackIndex,
  };

  let content: React.ReactNode = null;
  if (clip.type === 'video') {
    content = clip.mediaUrl ? (
      <VideoClipElement clip={clip} timelineTime={timelineTime} isPlaying={isPlaying} silenced={silenced} />
    ) : (
      <div className="text-xs text-gray-400">No media source for “{clip.name}”</div>
    );
  } else if (clip.type === 'image') {
    // eslint-disable-next-line @next/next/no-img-element -- user media served by the API
    content = <img src={resolveMediaUrl(clip.mediaUrl)} alt={clip.name} className="w-full h-full object-cover" draggable={false} />;
  } else if (clip.type === 'text' && clip.text) {
    const cfg = clip.text;
    const unit = canvasHeight / 1080;
    content = (
      <div
        className="whitespace-pre-wrap max-w-[90%]"
        style={{
          fontFamily: cfg.fontFamily,
          fontSize: `${cfg.fontSize * unit}px`,
          fontWeight: cfg.fontWeight,
          fontStyle: cfg.fontStyle,
          letterSpacing: `${cfg.letterSpacing * unit}px`,
          lineHeight: cfg.lineHeight,
          color: cfg.color,
          backgroundColor: cfg.backgroundColor ?? 'transparent',
          textAlign: cfg.textAlign,
          padding: `${cfg.padding * unit}px`,
          borderRadius: `${cfg.borderRadius * unit}px`,
          WebkitTextStroke: cfg.strokeWidth > 0 ? `${cfg.strokeWidth * unit}px ${cfg.strokeColor ?? '#000000'}` : undefined,
          textShadow:
            cfg.shadowBlur || cfg.shadowOffsetX || cfg.shadowOffsetY
              ? `${cfg.shadowOffsetX * unit}px ${cfg.shadowOffsetY * unit}px ${cfg.shadowBlur * unit}px ${cfg.shadowColor ?? 'rgba(0,0,0,0.8)'}`
              : undefined,
        }}
      >
        {cfg.content}
      </div>
    );
  }

  if (!content) return null;

  return (
    <div className="absolute inset-0 flex items-center justify-center overflow-hidden pointer-events-none" style={style}>
      {content}
      {vignette > 0 && (
        <div
          className="absolute inset-0"
          style={{ background: `radial-gradient(ellipse at center, transparent 45%, rgba(0,0,0,${vignette}) 100%)` }}
        />
      )}
    </div>
  );
}
