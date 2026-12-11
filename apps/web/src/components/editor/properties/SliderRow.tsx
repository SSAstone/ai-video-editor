'use client';

import React from 'react';
import { Slider } from '../../ui/slider';
import { Label } from '../../ui/label';

interface SliderRowProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  display: string;
  onChange: (value: number) => void;
}

export function SliderRow({ label, value, min, max, step, display, onChange }: SliderRowProps) {
  return (
    <div className="space-y-1">
      <div className="flex justify-between items-center text-xs">
        <Label>{label}</Label>
        <span className="text-gray-400 font-mono text-[11px]">{display}</span>
      </div>
      <Slider value={[value]} min={min} max={max} step={step} onValueChange={([v]) => onChange(v)} />
    </div>
  );
}
