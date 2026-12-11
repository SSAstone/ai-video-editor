import { v4 as uuidv4 } from 'uuid';
import { Clip, TextConfigSchema, Timeline, Track } from '@ai-video-studio/video-schema';

export interface TemplateSeed {
  name: string;
  description: string;
  category: string;
  aspectRatio: string;
  timeline: Timeline;
}

const emptyTrack = (type: Track['type'], name: string, index: number, clips: Clip[] = []): Track => ({
  id: uuidv4(),
  type,
  name,
  index,
  isLocked: false,
  isMuted: false,
  isVisible: true,
  clips,
});

function textClip(trackId: string, content: string, start: number, duration: number, y: number, overrides: Record<string, unknown> = {}): Clip {
  return {
    id: uuidv4(),
    trackId,
    name: content.slice(0, 24),
    type: 'text',
    start,
    duration,
    sourceStart: 0,
    transform: { x: 0, y, scale: 1, rotation: 0, opacity: 1, zIndex: 10 },
    audio: { volume: 1, muted: false, speed: 1, fadeInDuration: 0, fadeOutDuration: 0, pan: 0 },
    text: TextConfigSchema.parse({ content, ...overrides }),
    effects: [],
  };
}

function buildTimeline(name: string, width: number, height: number, duration: number, titles: Array<{ content: string; start: number; duration: number; y: number; overrides?: Record<string, unknown> }>): Timeline {
  const textTrack = emptyTrack('text', 'Text & Titles', 2);
  textTrack.clips = titles.map((t) => textClip(textTrack.id, t.content, t.start, t.duration, t.y, t.overrides));
  return {
    id: uuidv4(),
    name,
    width,
    height,
    fps: 30,
    duration,
    backgroundColor: '#000000',
    tracks: [emptyTrack('video', 'Video 1', 0), emptyTrack('audio', 'Audio 1', 1), textTrack],
    version: 1,
  };
}

/** Starter templates (ids are regenerated whenever a project is created from them). */
export const buildDefaultTemplates = (): TemplateSeed[] => [
  {
    name: 'Social Hook (9:16)',
    description: 'Vertical short-form layout with an attention-grabbing hook title.',
    category: 'Social Media',
    aspectRatio: '9:16',
    timeline: buildTimeline('Social Hook', 1080, 1920, 15, [
      { content: 'WAIT FOR IT', start: 0, duration: 3, y: -300, overrides: { fontSize: 96, fontWeight: '900', color: '#FFE600', backgroundColor: 'rgba(0,0,0,0.8)' } },
    ]),
  },
  {
    name: 'YouTube Intro (16:9)',
    description: 'Widescreen layout with a title and a lower-third caption.',
    category: 'YouTube',
    aspectRatio: '16:9',
    timeline: buildTimeline('YouTube Intro', 1920, 1080, 30, [
      { content: 'Your Title Here', start: 0, duration: 4, y: 0, overrides: { fontSize: 120, fontWeight: '800' } },
      { content: 'Subscribe for more', start: 4, duration: 4, y: 380, overrides: { fontSize: 56, backgroundColor: 'rgba(0,0,0,0.6)' } },
    ]),
  },
  {
    name: 'Square Announcement (1:1)',
    description: 'Square layout for feed posts with a centered announcement.',
    category: 'Social Media',
    aspectRatio: '1:1',
    timeline: buildTimeline('Announcement', 1080, 1080, 10, [
      { content: 'Big News', start: 0, duration: 5, y: 0, overrides: { fontSize: 110, fontWeight: '900' } },
    ]),
  },
];
