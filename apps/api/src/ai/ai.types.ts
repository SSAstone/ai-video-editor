import type { Clip, Timeline } from '@ai-video-studio/video-schema';

export interface MediaSummary {
  id: string;
  name: string;
  type: string;
  duration?: number;
  width?: number;
  height?: number;
}

/** Requests for real (ffmpeg-backed) analyses that the service resolves into commands. */
export type AnalysisRequest =
  | { type: 'remove_silence'; thresholdDb?: number; minSilenceSeconds?: number }
  | { type: 'split_scenes'; threshold?: number };

export interface PlanInput {
  prompt: string;
  timeline: Timeline;
  media: MediaSummary[];
  selectedClipIds: string[];
}

/** What a provider hands back. UNTRUSTED: always re-validated by the service. */
export interface RawProviderPlan {
  explanation?: unknown;
  commands?: unknown;
  analyses?: unknown;
  confidence?: unknown;
}

export interface TranscriptSegment {
  /** seconds, relative to the start of the audio that was transcribed */
  start: number;
  end: number;
  text: string;
}

export interface Transcript {
  language?: string;
  segments: TranscriptSegment[];
}

export interface AiProvider {
  readonly name: string;
  planEdits(input: PlanInput): Promise<unknown>;
  transcribe?(audioPath: string, options?: { language?: string }): Promise<Transcript>;
}

export const AI_PROVIDER = Symbol('AI_PROVIDER');

/** A clip together with the track it lives on. */
export interface LocatedClip {
  clip: Clip;
  trackId: string;
}
