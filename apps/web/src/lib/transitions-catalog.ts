import type { TransitionType } from '@ai-video-studio/video-schema';

export interface TransitionDefinition {
  type: Exclude<TransitionType, 'none'>;
  label: string;
  description: string;
}

/**
 * Transitions the renderer implements (apps/render-worker/src/filter-graph.ts FADE_TRANSITIONS):
 * all three are alpha fades at the start (transitionIn) or end (transitionOut) of a clip.
 * The preview renders them identically, so nothing offered here is preview-only or render-only.
 */
export const TRANSITION_CATALOG: readonly TransitionDefinition[] = [
  { type: 'fade', label: 'Fade', description: 'Fade through transparency' },
  { type: 'crossfade', label: 'Crossfade', description: 'Smooth opacity blend' },
  { type: 'dissolve', label: 'Dissolve', description: 'Soft dissolve' },
];

export type TransitionSide = 'in' | 'out';

export const DEFAULT_TRANSITION_DURATION = 0.5;

/** Opacity multiplier of a clip at `time` caused by its fade-in / fade-out transitions. */
export function transitionOpacity(
  clip: {
    start: number;
    duration: number;
    transitionIn?: { type: TransitionType; duration: number };
    transitionOut?: { type: TransitionType; duration: number };
  },
  time: number
): number {
  const rel = time - clip.start;
  let opacity = 1;
  const tin = clip.transitionIn;
  if (tin && tin.type !== 'none' && tin.duration > 0) {
    opacity *= Math.min(1, Math.max(0, rel / Math.min(tin.duration, clip.duration)));
  }
  const tout = clip.transitionOut;
  if (tout && tout.type !== 'none' && tout.duration > 0) {
    opacity *= Math.min(1, Math.max(0, (clip.duration - rel) / Math.min(tout.duration, clip.duration)));
  }
  return opacity;
}
