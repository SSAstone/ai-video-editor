'use client';

import React from 'react';
import { Move } from 'lucide-react';
import type { Clip } from '@ai-video-studio/video-schema';
import { Input } from '../../ui/input';
import { Label } from '../../ui/label';
import { SliderRow } from './SliderRow';
import { SectionTitle } from './SectionTitle';

interface Props {
  clip: Clip;
  onUpdate: (updates: Partial<Clip>) => void;
}

export function TransformSection({ clip, onUpdate }: Props) {
  const t = clip.transform;
  const setTransform = (patch: Partial<Clip['transform']>) => onUpdate({ transform: { ...t, ...patch } });
  const setNumber = (key: 'x' | 'y') => (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = e.target.valueAsNumber;
    if (Number.isFinite(value)) setTransform({ [key]: value });
  };

  return (
    <div className="space-y-3 pb-4 border-b border-gray-800">
      <SectionTitle icon={<Move className="w-3.5 h-3.5" />} color="text-blue-400">
        Transform & Position
      </SectionTitle>

      <div className="grid grid-cols-2 gap-2">
        <div>
          <Label>Offset X</Label>
          <Input type="number" value={t.x} onChange={setNumber('x')} className="h-7 text-xs font-mono" />
        </div>
        <div>
          <Label>Offset Y</Label>
          <Input type="number" value={t.y} onChange={setNumber('y')} className="h-7 text-xs font-mono" />
        </div>
      </div>

      <SliderRow label="Scale (Zoom)" value={t.scale} min={0.1} max={3} step={0.05} display={`${(t.scale * 100).toFixed(0)}%`} onChange={(scale) => setTransform({ scale })} />
      <SliderRow label="Rotation" value={t.rotation} min={-180} max={180} step={1} display={`${t.rotation}°`} onChange={(rotation) => setTransform({ rotation })} />
      <SliderRow label="Opacity" value={t.opacity} min={0} max={1} step={0.05} display={`${(t.opacity * 100).toFixed(0)}%`} onChange={(opacity) => setTransform({ opacity })} />
    </div>
  );
}
