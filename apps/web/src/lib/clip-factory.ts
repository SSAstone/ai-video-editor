import type { Clip, TextConfig } from '@ai-video-studio/video-schema';
import { MediaAssetDto, MediaType } from '@ai-video-studio/shared-types';
import { quantizeToFrames } from '@ai-video-studio/timeline-engine';
import { resolveMediaUrl } from './media';
import { uuidv4 } from './uuid';

export const DEFAULT_IMAGE_DURATION = 5;
export const DEFAULT_TEXT_DURATION = 4;

const DEFAULT_TRANSFORM: Clip['transform'] = { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, zIndex: 0 };
const DEFAULT_AUDIO: Clip['audio'] = {
  volume: 1,
  muted: false,
  speed: 1,
  fadeInDuration: 0,
  fadeOutDuration: 0,
  pan: 0,
};

/** Duration the asset can contribute to the timeline, or null when it has no usable duration yet. */
export function assetClipDuration(asset: MediaAssetDto): number | null {
  if (asset.type === MediaType.IMAGE) return DEFAULT_IMAGE_DURATION;
  const d = asset.metadata?.duration;
  return typeof d === 'number' && d > 0 ? d : null;
}

export function clipTypeForAsset(asset: MediaAssetDto): Clip['type'] {
  if (asset.type === MediaType.AUDIO) return 'audio';
  if (asset.type === MediaType.IMAGE) return 'image';
  return 'video';
}

/** Builds a timeline clip for a processed media asset. Returns null if the asset has no duration. */
export function buildMediaClip(asset: MediaAssetDto, trackId: string, start: number, fps: number): Clip | null {
  const duration = assetClipDuration(asset);
  if (duration === null) return null;
  const type = clipTypeForAsset(asset);
  return {
    id: uuidv4(),
    trackId,
    name: asset.name,
    type,
    start,
    duration: quantizeToFrames(duration, fps),
    sourceStart: 0,
    sourceDuration: type === 'image' ? undefined : duration,
    mediaId: asset.id,
    mediaUrl: resolveMediaUrl(asset.url),
    transform: { ...DEFAULT_TRANSFORM },
    audio: { ...DEFAULT_AUDIO },
    effects: [],
  };
}

export interface TextPreset {
  name: string;
  description: string;
  content: string;
  fontSize: number;
  fontWeight: TextConfig['fontWeight'];
  color: string;
  backgroundColor?: string;
  textAlign: TextConfig['textAlign'];
  /** vertical offset in timeline pixels (positive = down) */
  offsetY: number;
}

export function buildTextClip(preset: TextPreset, trackId: string, start: number): Clip {
  return {
    id: uuidv4(),
    trackId,
    name: `Text: ${preset.content.slice(0, 18)}`,
    type: 'text',
    start,
    duration: DEFAULT_TEXT_DURATION,
    sourceStart: 0,
    transform: { ...DEFAULT_TRANSFORM, y: preset.offsetY, zIndex: 10 },
    audio: { ...DEFAULT_AUDIO },
    text: {
      content: preset.content,
      fontFamily: 'Inter, sans-serif',
      fontSize: preset.fontSize,
      fontWeight: preset.fontWeight,
      fontStyle: 'normal',
      color: preset.color,
      backgroundColor: preset.backgroundColor,
      textAlign: preset.textAlign,
      letterSpacing: 0,
      lineHeight: 1.2,
      strokeWidth: 0,
      shadowBlur: 10,
      shadowOffsetX: 0,
      shadowOffsetY: 2,
      padding: 12,
      borderRadius: 6,
    },
    effects: [],
  };
}
