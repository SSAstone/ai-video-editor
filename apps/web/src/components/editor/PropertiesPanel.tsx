'use client';

import React from 'react';
import { Sliders, Trash2, Lock } from 'lucide-react';
import { useEditorStore } from '../../stores/editor.store';
import { Button } from '../ui/button';
import { TextSection } from './properties/TextSection';
import { TransformSection } from './properties/TransformSection';
import { AudioSection } from './properties/AudioSection';
import { EffectsSection } from './properties/EffectsSection';
import { TransitionsSection } from './properties/TransitionsSection';

export function PropertiesPanel() {
  const clip = useEditorStore((s) => s.getSelectedClip());
  const track = useEditorStore((s) => (clip ? s.timeline?.tracks.find((t) => t.id === clip.trackId) : undefined));
  const updateSelectedClip = useEditorStore((s) => s.updateSelectedClip);
  const deleteSelectedClip = useEditorStore((s) => s.deleteSelectedClip);

  if (!clip || !track) {
    return (
      <aside className="w-72 h-full border-l border-gray-800 bg-[#0B0F17] p-5 flex flex-col items-center justify-center text-center select-none text-gray-500">
        <Sliders className="w-8 h-8 mb-2 opacity-40" />
        <span className="text-xs font-semibold text-gray-400">No Clip Selected</span>
        <span className="text-[10px] text-gray-600 mt-1 max-w-[180px]">
          Click any clip on the timeline to edit its position, scale, text, or audio properties.
        </span>
      </aside>
    );
  }

  const hasAudio = clip.type === 'video' || clip.type === 'audio';
  const hasVisual = clip.type !== 'audio';

  return (
    <aside className="w-72 h-full border-l border-gray-800 bg-[#0B0F17] flex flex-col overflow-y-auto select-none p-4 space-y-5 text-gray-200">
      <div className="flex items-center justify-between pb-3 border-b border-gray-800">
        <div className="min-w-0 pr-2">
          <span className="text-xs font-bold text-white block truncate">{clip.name}</span>
          <span className="text-[10px] font-mono text-gray-500 uppercase">
            {clip.type} • {clip.duration.toFixed(2)}s
          </span>
        </div>
        <Button
          onClick={deleteSelectedClip}
          disabled={track.isLocked}
          variant="ghost"
          size="iconSm"
          title="Delete clip (Delete)"
          className="text-gray-500 hover:text-red-400"
        >
          <Trash2 className="w-4 h-4" />
        </Button>
      </div>

      {track.isLocked && (
        <div className="flex items-center space-x-1.5 text-[11px] text-blue-300 bg-blue-500/10 border border-blue-500/20 rounded-lg p-2">
          <Lock className="w-3 h-3 shrink-0" />
          <span>This track is locked. Unlock it to edit the clip.</span>
        </div>
      )}

      <div className={`space-y-5 ${track.isLocked ? 'pointer-events-none opacity-50' : ''}`}>
        <TextSection clip={clip} onUpdate={updateSelectedClip} />
        {hasVisual && <TransformSection clip={clip} onUpdate={updateSelectedClip} />}
        <EffectsSection clip={clip} onUpdate={updateSelectedClip} />
        <TransitionsSection clip={clip} onUpdate={updateSelectedClip} />
        {hasAudio && <AudioSection clip={clip} onUpdate={updateSelectedClip} />}
      </div>
    </aside>
  );
}
