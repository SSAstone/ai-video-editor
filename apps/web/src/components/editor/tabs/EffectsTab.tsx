'use client';

import React from 'react';
import { Sliders, Sparkles } from 'lucide-react';
import type { EffectType } from '@ai-video-studio/video-schema';
import { useEditorStore } from '../../../stores/editor.store';
import { EFFECT_CATALOG } from '../../../lib/effects-catalog';
import { uuidv4 } from '../../../lib/uuid';

export function EffectsTab() {
  const selectedClip = useEditorStore((s) => s.getSelectedClip());
  const updateSelectedClip = useEditorStore((s) => s.updateSelectedClip);

  const supportsEffects = selectedClip?.type === 'video' || selectedClip?.type === 'image';

  const toggleEffect = (type: EffectType, defaultValue: number) => {
    if (!selectedClip || !supportsEffects) return;
    const existing = selectedClip.effects ?? [];
    if (existing.some((e) => e.type === type)) {
      updateSelectedClip({ effects: existing.filter((e) => e.type !== type) });
    } else {
      updateSelectedClip({ effects: [...existing, { id: uuidv4(), type, value: defaultValue, enabled: true }] });
    }
  };

  return (
    <div className="h-full flex flex-col p-3 space-y-3 overflow-y-auto">
      <div className="text-xs font-semibold text-gray-300 flex items-center space-x-1.5">
        <Sparkles className="w-4 h-4 text-pink-400" />
        <span>Video Effects & Filters</span>
      </div>

      {!supportsEffects && (
        <div className="text-[11px] text-pink-400/90 bg-pink-500/10 border border-pink-500/20 p-2.5 rounded-lg">
          Select a video or image clip on the timeline to apply visual effects.
        </div>
      )}

      <div className="grid grid-cols-2 gap-2">
        {EFFECT_CATALOG.map((eff) => {
          const isActive = !!selectedClip?.effects?.some((e) => e.type === eff.type);
          return (
            <button
              key={eff.type}
              type="button"
              disabled={!supportsEffects}
              onClick={() => toggleEffect(eff.type, eff.defaultValue)}
              title={isActive ? 'Click to remove' : eff.description}
              className={`p-3 rounded-lg border text-left transition-all disabled:opacity-40 disabled:cursor-not-allowed ${
                isActive
                  ? 'border-pink-500 bg-pink-500/20 text-white'
                  : 'border-gray-800 bg-gray-900/80 text-gray-300 hover:border-gray-700 hover:bg-gray-800'
              }`}
            >
              <div className="w-7 h-7 rounded bg-gray-800 flex items-center justify-center text-pink-400 mb-2">
                <Sliders className="w-4 h-4" />
              </div>
              <div className="text-xs font-bold truncate">{eff.label}</div>
              <div className="text-[10px] text-gray-400 line-clamp-2 mt-0.5">{eff.description}</div>
            </button>
          );
        })}
      </div>
      <p className="text-[10px] text-gray-500">Adjust intensity in the properties panel on the right.</p>
    </div>
  );
}
