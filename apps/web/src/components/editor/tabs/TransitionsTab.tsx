'use client';

import React, { useState } from 'react';
import { ArrowRightLeft, Blend, X } from 'lucide-react';
import type { Clip, TransitionType } from '@ai-video-studio/video-schema';
import { useEditorStore } from '../../../stores/editor.store';
import { uuidv4 } from '../../../lib/uuid';
import {
  DEFAULT_TRANSITION_DURATION,
  TRANSITION_CATALOG,
  TransitionSide,
} from '../../../lib/transitions-catalog';

export function TransitionsTab() {
  const selectedClip = useEditorStore((s) => s.getSelectedClip());
  const updateSelectedClip = useEditorStore((s) => s.updateSelectedClip);
  const [side, setSide] = useState<TransitionSide>('in');

  const field: 'transitionIn' | 'transitionOut' = side === 'in' ? 'transitionIn' : 'transitionOut';
  const current = selectedClip?.[field];
  const supported = selectedClip && selectedClip.type !== 'audio';

  const apply = (type: Exclude<TransitionType, 'none'>) => {
    if (!selectedClip || !supported) return;
    const duration = Math.min(current?.duration ?? DEFAULT_TRANSITION_DURATION, selectedClip.duration);
    const update: Partial<Clip> = { [field]: { id: current?.id ?? uuidv4(), type, duration } };
    updateSelectedClip(update);
  };

  const clear = () => {
    if (!selectedClip || !current) return;
    updateSelectedClip({ [field]: undefined });
  };

  return (
    <div className="h-full flex flex-col p-3 space-y-3 overflow-y-auto">
      <div className="text-xs font-semibold text-gray-300 flex items-center space-x-1.5">
        <ArrowRightLeft className="w-4 h-4 text-amber-400" />
        <span>Transitions</span>
      </div>

      <div className="flex items-center space-x-1 bg-gray-900 p-1 rounded-lg border border-gray-800">
        {(['in', 'out'] as const).map((s) => (
          <button
            key={s}
            onClick={() => setSide(s)}
            className={`flex-1 text-[11px] font-semibold py-1 rounded transition-colors ${
              side === s ? 'bg-amber-600 text-white' : 'text-gray-400 hover:text-gray-200'
            }`}
          >
            {s === 'in' ? 'Clip start' : 'Clip end'}
          </button>
        ))}
      </div>

      {!supported && (
        <div className="text-[11px] text-amber-400/90 bg-amber-500/10 border border-amber-500/20 p-2.5 rounded-lg">
          Select a video, image or text clip on the timeline first, then click a transition to apply it.
        </div>
      )}

      <div className="grid grid-cols-2 gap-2">
        {TRANSITION_CATALOG.map((t) => (
          <button
            key={t.type}
            type="button"
            disabled={!supported}
            onClick={() => apply(t.type)}
            className={`p-3 rounded-lg border text-left transition-all disabled:opacity-40 disabled:cursor-not-allowed ${
              current?.type === t.type
                ? 'border-amber-500 bg-amber-500/20 text-white'
                : 'border-gray-800 bg-gray-900/80 text-gray-300 hover:border-gray-700 hover:bg-gray-800'
            }`}
          >
            <div className="w-7 h-7 rounded bg-gray-800 flex items-center justify-center text-amber-400 mb-2">
              <Blend className="w-4 h-4" />
            </div>
            <div className="text-xs font-bold truncate">{t.label}</div>
            <div className="text-[10px] text-gray-400 line-clamp-2 mt-0.5">{t.description}</div>
          </button>
        ))}
      </div>

      {current && (
        <button
          onClick={clear}
          className="flex items-center justify-center space-x-1 text-[11px] text-gray-400 hover:text-red-400 border border-gray-800 rounded-lg py-1.5"
        >
          <X className="w-3 h-3" />
          <span>Remove transition</span>
        </button>
      )}
      <p className="text-[10px] text-gray-500">Duration can be changed in the properties panel.</p>
    </div>
  );
}
