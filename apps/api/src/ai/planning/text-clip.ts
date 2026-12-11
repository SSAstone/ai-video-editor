import { v4 as uuidv4 } from 'uuid';
import type { Clip, SerializedCommand, Timeline, Track } from '@ai-video-studio/video-schema';

export function makeTextClip(args: {
  trackId: string;
  text: string;
  start: number;
  duration: number;
  name?: string;
  style: 'title' | 'subtitle';
  timeline: Pick<Timeline, 'width' | 'height'>;
  id?: string;
}): Clip {
  const scale = args.timeline.height / 1080;
  const isTitle = args.style === 'title';
  return {
    id: args.id ?? uuidv4(),
    trackId: args.trackId,
    name: args.name ?? `${isTitle ? 'Title' : 'Subtitle'}: ${args.text.slice(0, 24)}`,
    type: 'text',
    start: args.start,
    duration: args.duration,
    sourceStart: 0,
    transform: {
      x: 0,
      y: isTitle ? 0 : Math.round(args.timeline.height * 0.35),
      scale: 1,
      rotation: 0,
      opacity: 1,
      zIndex: 10,
    },
    audio: { volume: 1, muted: false, speed: 1, fadeInDuration: 0, fadeOutDuration: 0, pan: 0 },
    text: {
      content: args.text,
      fontFamily: 'Inter, sans-serif',
      fontSize: Math.max(8, Math.round((isTitle ? 64 : 40) * scale)),
      fontWeight: isTitle ? '800' : '700',
      fontStyle: 'normal',
      color: '#FFFFFF',
      backgroundColor: isTitle ? undefined : 'rgba(0, 0, 0, 0.6)',
      textAlign: 'center',
      letterSpacing: 0,
      lineHeight: 1.2,
      strokeWidth: 0,
      shadowBlur: isTitle ? 10 : 0,
      shadowOffsetX: 0,
      shadowOffsetY: isTitle ? 2 : 0,
      padding: isTitle ? 12 : 8,
      borderRadius: 6,
    },
    effects: [],
  };
}

/**
 * Finds an unlocked text track (optionally by name) or returns an ADD_TRACK command for a new one.
 * Returns an error string when only locked candidates exist.
 */
export function ensureTextTrack(
  timeline: Timeline,
  name: string,
  newId: () => string = uuidv4,
  /** when no track with `name` exists, reuse any unlocked text track before creating one */
  reuseAnyTextTrack = false
): { trackId: string; command?: SerializedCommand } | { error: string } {
  const named = timeline.tracks.filter((t) => t.type === 'text' && t.name.toLowerCase() === name.toLowerCase());
  const usable = named.find((t) => !t.isLocked);
  if (usable) return { trackId: usable.id };
  if (reuseAnyTextTrack && named.length === 0) {
    const any = timeline.tracks.find((t) => t.type === 'text' && !t.isLocked);
    if (any) return { trackId: any.id };
  }
  if (named.length > 0) return { error: `The "${name}" track is locked; unlock it first.` };
  const track: Track = {
    id: newId(),
    type: 'text',
    name,
    index: timeline.tracks.reduce((m, t) => Math.max(m, t.index), -1) + 1,
    isLocked: false,
    isMuted: false,
    isVisible: true,
    clips: [],
  };
  return { trackId: track.id, command: { type: 'ADD_TRACK', payload: { track } } };
}
