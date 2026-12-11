'use client';

import React from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import type { Clip } from '@ai-video-studio/video-schema';
import { SliderRow } from './SliderRow';
import { SectionTitle } from './SectionTitle';
import { maxClipDuration } from '../../../lib/timeline-utils';

interface Props {
  clip: Clip;
  onUpdate: (updates: Partial<Clip>) => void;
}

export function AudioSection({ clip, onUpdate }: Props) {
  const a = clip.audio;
  const setAudio = (patch: Partial<Clip['audio']>) => onUpdate({ audio: { ...a, ...patch } });

  const setSpeed = (speed: number) => {
    // a faster clip consumes more source per second: never run past the end of the source file
    const limit = maxClipDuration({ ...clip, audio: { ...a, speed } }, clip.sourceStart);
    onUpdate({ audio: { ...a, speed }, ...(clip.duration > limit ? { duration: limit } : {}) });
  };

  const fadeMax = Math.max(0.1, clip.duration);

  return (
    <div className="space-y-3 pb-4 border-b border-gray-800">
      <div className="flex items-center justify-between">
        <SectionTitle icon={<Volume2 className="w-3.5 h-3.5" />} color="text-emerald-400">
          Audio & Speed
        </SectionTitle>
        <button
          onClick={() => setAudio({ muted: !a.muted })}
          className={`p-1 rounded ${a.muted ? 'text-red-400' : 'text-gray-400 hover:text-white'}`}
          title={a.muted ? 'Unmute clip' : 'Mute clip'}
        >
          {a.muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
        </button>
      </div>

      <SliderRow label="Volume" value={a.volume} min={0} max={2} step={0.05} display={`${(a.volume * 100).toFixed(0)}%`} onChange={(volume) => setAudio({ volume })} />
      <SliderRow label="Speed" value={a.speed} min={0.25} max={4} step={0.25} display={`${a.speed}x`} onChange={setSpeed} />
      <SliderRow label="Fade in" value={a.fadeInDuration} min={0} max={fadeMax} step={0.1} display={`${a.fadeInDuration.toFixed(1)}s`} onChange={(fadeInDuration) => setAudio({ fadeInDuration })} />
      <SliderRow label="Fade out" value={a.fadeOutDuration} min={0} max={fadeMax} step={0.1} display={`${a.fadeOutDuration.toFixed(1)}s`} onChange={(fadeOutDuration) => setAudio({ fadeOutDuration })} />
    </div>
  );
}
