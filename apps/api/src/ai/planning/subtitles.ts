import { v4 as uuidv4 } from 'uuid';
import type { Clip, SerializedCommand, Timeline } from '@ai-video-studio/video-schema';
import type { TranscriptSegment } from '../ai.types';
import { clipSpeed, q } from './time-mapping';
import { ensureTextTrack, makeTextClip } from './text-clip';

export const SUBTITLE_TRACK_NAME = 'Subtitles';
const MAX_CUE_CHARS = 120;

export interface ClipTranscript {
  clip: Clip;
  /**
   * Segment times are relative to the START of the extracted audio, which begins at clip.sourceStart
   * and covers clip.duration * speed seconds of source audio.
   */
  segments: TranscriptSegment[];
}

/** Maps a time relative to the extracted audio onto the timeline. */
export function transcriptTimeToTimeline(clip: Clip, relative: number): number {
  return clip.start + relative / clipSpeed(clip);
}

export function buildSubtitleCommands(
  timeline: Timeline,
  transcripts: ClipTranscript[],
  newId: () => string = uuidv4
): { commands: SerializedCommand[]; cueCount: number; error?: string } {
  const fps = timeline.fps || 30;
  const track = ensureTextTrack(timeline, SUBTITLE_TRACK_NAME, newId);
  if ('error' in track) return { commands: [], cueCount: 0, error: track.error };

  const commands: SerializedCommand[] = track.command ? [track.command] : [];
  let cueCount = 0;

  for (const { clip, segments } of transcripts) {
    const clipEnd = clip.start + clip.duration;
    const cues = segments
      .map((seg) => ({
        text: seg.text.replace(/\s+/g, ' ').trim().slice(0, MAX_CUE_CHARS),
        start: Math.max(clip.start, transcriptTimeToTimeline(clip, seg.start)),
        end: Math.min(clipEnd, transcriptTimeToTimeline(clip, seg.end)),
      }))
      .filter((c) => c.text.length > 0 && c.end - c.start > 0.05)
      .sort((a, b) => a.start - b.start);

    cues.forEach((cue, i) => {
      // never let consecutive cues overlap
      const next = cues[i + 1];
      const end = next ? Math.min(cue.end, next.start) : cue.end;
      const start = q(cue.start, fps);
      const duration = q(end - cue.start, fps);
      if (duration < 1 / fps) return;
      commands.push({
        type: 'ADD_CLIP',
        payload: {
          trackId: track.trackId,
          clip: makeTextClip({
            trackId: track.trackId,
            text: cue.text,
            start,
            duration,
            name: `Sub: ${cue.text.slice(0, 24)}`,
            style: 'subtitle',
            timeline,
            id: newId(),
          }),
        },
      });
      cueCount++;
    });
  }
  return { commands, cueCount };
}
