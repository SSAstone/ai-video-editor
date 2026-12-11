import type { EffectType } from '@ai-video-studio/video-schema';

export interface EffectDefinition {
  type: EffectType;
  label: string;
  description: string;
  /** value used when the effect is first applied */
  defaultValue: number;
  min: number;
  max: number;
  step: number;
  /** value at which the effect has no visible influence */
  neutral: number;
  unit: string;
}

/**
 * The effects the editor offers: every EffectTypeSchema entry, all implemented by the render worker
 * (apps/render-worker/src/filter-graph.ts effectFilter) and mirrored by the preview (CSS filters,
 * plus a radial overlay for the vignette).
 */
export const EFFECT_CATALOG: readonly EffectDefinition[] = [
  { type: 'brightness', label: 'Brightness', description: 'Lighten or darken', defaultValue: 1.2, min: 0, max: 2, step: 0.05, neutral: 1, unit: 'x' },
  { type: 'contrast', label: 'Contrast', description: 'Stronger or flatter tones', defaultValue: 1.3, min: 0, max: 2, step: 0.05, neutral: 1, unit: 'x' },
  { type: 'saturation', label: 'Saturation', description: 'Vibrant or muted colour', defaultValue: 1.4, min: 0, max: 3, step: 0.05, neutral: 1, unit: 'x' },
  { type: 'grayscale', label: 'Black & White', description: 'Remove colour', defaultValue: 1, min: 0, max: 1, step: 0.05, neutral: 0, unit: '' },
  { type: 'sepia', label: 'Sepia', description: 'Warm vintage tone', defaultValue: 0.8, min: 0, max: 1, step: 0.05, neutral: 0, unit: '' },
  { type: 'blur', label: 'Blur', description: 'Soft focus', defaultValue: 4, min: 0, max: 20, step: 0.5, neutral: 0, unit: 'px' },
  { type: 'invert', label: 'Invert', description: 'Negative colours', defaultValue: 1, min: 0, max: 1, step: 1, neutral: 0, unit: '' },
  { type: 'hue_rotate', label: 'Hue Shift', description: 'Rotate colours around the wheel', defaultValue: 90, min: -180, max: 180, step: 5, neutral: 0, unit: '°' },
  { type: 'vignette', label: 'Vignette', description: 'Darkened edges', defaultValue: 0.6, min: 0, max: 1, step: 0.05, neutral: 0, unit: '' },
];

export function getEffectDefinition(type: EffectType): EffectDefinition | undefined {
  return EFFECT_CATALOG.find((e) => e.type === type);
}

/** CSS `filter` string for the preview. */
export function effectsToCssFilter(effects: { type: EffectType; value: number; enabled: boolean }[]): string | undefined {
  const parts: string[] = [];
  for (const effect of effects) {
    if (!effect.enabled) continue;
    switch (effect.type) {
      case 'brightness':
        parts.push(`brightness(${effect.value})`);
        break;
      case 'contrast':
        parts.push(`contrast(${effect.value})`);
        break;
      case 'saturation':
        parts.push(`saturate(${effect.value})`);
        break;
      case 'blur':
        parts.push(`blur(${effect.value}px)`);
        break;
      case 'grayscale':
        parts.push(`grayscale(${effect.value})`);
        break;
      case 'sepia':
        parts.push(`sepia(${effect.value})`);
        break;
      case 'invert':
        if (effect.value > 0) parts.push('invert(1)');
        break;
      case 'hue_rotate':
        parts.push(`hue-rotate(${effect.value}deg)`);
        break;
      default:
        break; // vignette is an overlay, see vignetteStrength()
    }
  }
  return parts.length > 0 ? parts.join(' ') : undefined;
}

/** Strength (0..1) of the enabled vignette effect, or 0 when there is none. */
export function vignetteStrength(effects: { type: EffectType; value: number; enabled: boolean }[]): number {
  const v = effects.find((e) => e.type === 'vignette' && e.enabled);
  return v ? Math.min(1, Math.max(0, v.value)) : 0;
}
