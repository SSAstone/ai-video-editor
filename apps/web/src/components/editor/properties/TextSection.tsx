'use client';

import React from 'react';
import { Type, AlignLeft, AlignCenter, AlignRight } from 'lucide-react';
import type { Clip, TextConfig } from '@ai-video-studio/video-schema';
import { Label } from '../../ui/label';
import { SliderRow } from './SliderRow';
import { SectionTitle } from './SectionTitle';

interface Props {
  clip: Clip;
  onUpdate: (updates: Partial<Clip>) => void;
}

const ALIGNMENTS = [
  { value: 'left', icon: <AlignLeft className="w-3 h-3" /> },
  { value: 'center', icon: <AlignCenter className="w-3 h-3" /> },
  { value: 'right', icon: <AlignRight className="w-3 h-3" /> },
] as const;

/** Hex colour usable by <input type=color>; anything else (rgba(), names) falls back to black. */
function toHex(color: string | undefined, fallback: string): string {
  return color && /^#[0-9a-fA-F]{6}$/.test(color) ? color : fallback;
}

export function TextSection({ clip, onUpdate }: Props) {
  const text = clip.text;
  if (clip.type !== 'text' || !text) return null;
  const setText = (patch: Partial<TextConfig>) => onUpdate({ text: { ...text, ...patch } });

  return (
    <div className="space-y-3 pb-4 border-b border-gray-800">
      <SectionTitle icon={<Type className="w-3.5 h-3.5" />} color="text-purple-400">
        Text Settings
      </SectionTitle>

      <div className="space-y-1">
        <Label>Text Content</Label>
        <textarea
          value={text.content}
          onChange={(e) => setText({ content: e.target.value })}
          rows={2}
          className="w-full text-xs bg-gray-900 border border-gray-700 rounded-md p-2 text-white focus:outline-none focus:ring-1 focus:ring-purple-500"
        />
      </div>

      <SliderRow label="Font Size" value={text.fontSize} min={12} max={160} step={1} display={`${text.fontSize}px`} onChange={(fontSize) => setText({ fontSize })} />

      <div className="grid grid-cols-2 gap-2">
        <div>
          <Label>Text Color</Label>
          <div className="flex items-center space-x-2 mt-1">
            <input
              type="color"
              value={toHex(text.color, '#ffffff')}
              onChange={(e) => setText({ color: e.target.value })}
              className="w-7 h-7 rounded border border-gray-700 bg-transparent cursor-pointer"
            />
            <span className="text-[11px] font-mono text-gray-400">{text.color}</span>
          </div>
        </div>

        <div>
          <Label>Background</Label>
          <div className="flex items-center space-x-2 mt-1">
            <input
              type="color"
              value={toHex(text.backgroundColor, '#000000')}
              onChange={(e) => setText({ backgroundColor: e.target.value })}
              className="w-7 h-7 rounded border border-gray-700 bg-transparent cursor-pointer"
            />
            <button
              className="text-[11px] text-gray-400 hover:text-white underline"
              onClick={() => setText({ backgroundColor: undefined })}
            >
              none
            </button>
          </div>
        </div>
      </div>

      <div>
        <Label>Alignment</Label>
        <div className="flex items-center space-x-1 mt-1 bg-gray-900 p-0.5 rounded border border-gray-800">
          {ALIGNMENTS.map(({ value, icon }) => (
            <button
              key={value}
              onClick={() => setText({ textAlign: value })}
              className={`flex-1 py-1 flex items-center justify-center rounded text-xs transition-colors ${
                text.textAlign === value ? 'bg-purple-600 text-white' : 'text-gray-400 hover:text-white'
              }`}
              title={`Align ${value}`}
            >
              {icon}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
