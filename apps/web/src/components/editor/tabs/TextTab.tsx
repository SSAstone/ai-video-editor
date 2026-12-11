'use client';

import React from 'react';
import { Type, Plus } from 'lucide-react';
import { useEditorStore } from '../../../stores/editor.store';
import type { TextPreset } from '../../../lib/clip-factory';

const TEXT_PRESETS: TextPreset[] = [
  {
    name: 'Bold Heading',
    description: 'High-contrast centered title',
    content: 'MAIN TITLE',
    fontSize: 56,
    fontWeight: '900',
    color: '#FFFFFF',
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
    textAlign: 'center',
    offsetY: 0,
  },
  {
    name: 'Social Hook',
    description: 'Punchy yellow banner',
    content: 'WAIT FOR THE END',
    fontSize: 48,
    fontWeight: '800',
    color: '#FFE600',
    backgroundColor: '#000000',
    textAlign: 'center',
    offsetY: 0,
  },
  {
    name: 'Neon Glow',
    description: 'Futuristic cyan heading',
    content: 'NEON CYBER',
    fontSize: 52,
    fontWeight: '800',
    color: '#00F0FF',
    backgroundColor: 'rgba(10, 10, 20, 0.8)',
    textAlign: 'center',
    offsetY: 0,
  },
  {
    name: 'Lower Third',
    description: 'Speaker name banner',
    content: 'Speaker Name | Host',
    fontSize: 32,
    fontWeight: '600',
    color: '#FFFFFF',
    backgroundColor: 'rgba(30, 41, 59, 0.85)',
    textAlign: 'left',
    offsetY: 350,
  },
  {
    name: 'Subtitle Caption',
    description: 'Standard centered caption',
    content: 'Type your subtitle caption here',
    fontSize: 28,
    fontWeight: '700',
    color: '#FFFFFF',
    backgroundColor: 'rgba(0,0,0,0.7)',
    textAlign: 'center',
    offsetY: 380,
  },
];

export function TextTab() {
  const addTextClip = useEditorStore((s) => s.addTextClip);

  return (
    <div className="h-full flex flex-col p-3 space-y-3 overflow-y-auto">
      <div className="text-xs font-semibold text-gray-300 flex items-center space-x-1.5">
        <Type className="w-4 h-4 text-purple-400" />
        <span>Text & Title Presets</span>
      </div>

      <div className="space-y-2.5">
        {TEXT_PRESETS.map((preset) => (
          <button
            key={preset.name}
            type="button"
            onClick={() => addTextClip(preset)}
            className="group w-full text-left p-3 rounded-lg bg-gray-900/90 border border-gray-800 hover:border-purple-500/60 hover:bg-gray-800/80 transition-all flex items-center justify-between"
          >
            <div>
              <div className="text-xs font-bold text-gray-200 group-hover:text-purple-300">{preset.name}</div>
              <div className="text-[11px] text-gray-400 mt-0.5">{preset.description}</div>
              <div
                className="mt-2 text-xs px-2 py-1 rounded inline-block font-mono"
                style={{ backgroundColor: preset.backgroundColor, color: preset.color }}
              >
                {preset.content}
              </div>
            </div>
            <span className="h-7 w-7 flex items-center justify-center bg-purple-600 text-white rounded-md shrink-0 opacity-0 group-hover:opacity-100 transition-opacity">
              <Plus className="w-3.5 h-3.5" />
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
