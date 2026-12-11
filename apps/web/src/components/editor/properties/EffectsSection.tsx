'use client';

import React from 'react';
import { Sparkles, X } from 'lucide-react';
import type { Clip } from '@ai-video-studio/video-schema';
import { SliderRow } from './SliderRow';
import { SectionTitle } from './SectionTitle';
import { getEffectDefinition } from '../../../lib/effects-catalog';

interface Props {
  clip: Clip;
  onUpdate: (updates: Partial<Clip>) => void;
}

export function EffectsSection({ clip, onUpdate }: Props) {
  if (clip.type !== 'video' && clip.type !== 'image') return null;
  if (clip.effects.length === 0) return null;

  const patch = (id: string, changes: Partial<Clip['effects'][number]>) =>
    onUpdate({ effects: clip.effects.map((e) => (e.id === id ? { ...e, ...changes } : e)) });

  return (
    <div className="space-y-3 pb-4 border-b border-gray-800">
      <SectionTitle icon={<Sparkles className="w-3.5 h-3.5" />} color="text-pink-400">
        Effects
      </SectionTitle>
      {clip.effects.map((effect) => {
        const def = getEffectDefinition(effect.type);
        if (!def) return null;
        return (
          <div key={effect.id} className="space-y-1">
            <div className="flex items-center justify-between text-xs">
              <label className="flex items-center space-x-1.5 text-gray-300">
                <input
                  type="checkbox"
                  checked={effect.enabled}
                  onChange={(e) => patch(effect.id, { enabled: e.target.checked })}
                />
                <span>{def.label}</span>
              </label>
              <button
                onClick={() => onUpdate({ effects: clip.effects.filter((e) => e.id !== effect.id) })}
                className="text-gray-500 hover:text-red-400"
                title="Remove effect"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
            <SliderRow
              label="Intensity"
              value={effect.value}
              min={def.min}
              max={def.max}
              step={def.step}
              display={`${effect.value}${def.unit}`}
              onChange={(value) => patch(effect.id, { value })}
            />
          </div>
        );
      })}
    </div>
  );
}
