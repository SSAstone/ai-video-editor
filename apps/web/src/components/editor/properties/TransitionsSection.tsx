'use client';

import React from 'react';
import { ArrowRightLeft } from 'lucide-react';
import type { Clip } from '@ai-video-studio/video-schema';
import { SliderRow } from './SliderRow';
import { SectionTitle } from './SectionTitle';

interface Props {
  clip: Clip;
  onUpdate: (updates: Partial<Clip>) => void;
}

export function TransitionsSection({ clip, onUpdate }: Props) {
  const entries = [
    { field: 'transitionIn', label: 'Start transition', value: clip.transitionIn },
    { field: 'transitionOut', label: 'End transition', value: clip.transitionOut },
  ] as const;
  const active = entries.filter((e) => e.value && e.value.type !== 'none');
  if (active.length === 0) return null;

  const maxDuration = Math.min(5, Math.max(0.1, clip.duration));

  return (
    <div className="space-y-3 pb-4 border-b border-gray-800">
      <SectionTitle icon={<ArrowRightLeft className="w-3.5 h-3.5" />} color="text-amber-400">
        Transitions
      </SectionTitle>
      {active.map(({ field, label, value }) =>
        value ? (
          <SliderRow
            key={field}
            label={`${label} (${value.type})`}
            value={Math.min(value.duration, maxDuration)}
            min={0.1}
            max={maxDuration}
            step={0.1}
            display={`${value.duration.toFixed(1)}s`}
            onChange={(duration) => onUpdate({ [field]: { ...value, duration } })}
          />
        ) : null
      )}
    </div>
  );
}
