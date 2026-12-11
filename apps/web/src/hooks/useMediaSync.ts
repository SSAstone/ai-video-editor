'use client';

import { useEffect, useRef } from 'react';
import type { Clip } from '@ai-video-studio/video-schema';

/** Gain 0..1 of a clip at `time` including volume and fade in/out (HTMLMediaElement volume is capped at 1). */
export function clipGain(clip: Clip, time: number): number {
  const rel = time - clip.start;
  const remaining = clip.duration - rel;
  let gain = clip.audio.volume;
  if (clip.audio.fadeInDuration > 0 && rel < clip.audio.fadeInDuration) {
    gain *= Math.max(0, rel / clip.audio.fadeInDuration);
  }
  if (clip.audio.fadeOutDuration > 0 && remaining < clip.audio.fadeOutDuration) {
    gain *= Math.max(0, remaining / clip.audio.fadeOutDuration);
  }
  return Math.min(1, Math.max(0, gain));
}

const PAUSED_TOLERANCE = 0.04;
const PLAYING_DRIFT = 0.35;

interface Params {
  clip: Clip;
  timelineTime: number;
  isPlaying: boolean;
  silenced: boolean;
}

/**
 * Keeps an <audio>/<video> element in sync with the timeline clock: seeks while scrubbing, corrects drift
 * while playing, follows speed / volume / fades and pauses when the timeline pauses.
 */
export function useMediaSync<T extends HTMLMediaElement>({ clip, timelineTime, isPlaying, silenced }: Params) {
  const ref = useRef<T>(null);
  const speed = clip.audio.speed || 1;
  const targetTime = Math.max(0, (timelineTime - clip.start) * speed + (clip.sourceStart || 0));
  const gain = silenced || clip.audio.muted ? 0 : clipGain(clip, timelineTime);

  // keep the latest target available to event handlers without re-subscribing
  const targetRef = useRef(targetTime);
  targetRef.current = targetTime;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const drift = Math.abs(el.currentTime - targetTime);
    if (isPlaying ? drift > PLAYING_DRIFT : drift > PAUSED_TOLERANCE) el.currentTime = targetTime;
  }, [targetTime, isPlaying]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.playbackRate = speed;
    el.volume = gain;
    el.muted = gain === 0;
  }, [speed, gain]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (isPlaying) {
      if (Math.abs(el.currentTime - targetRef.current) > 0.15) el.currentTime = targetRef.current;
      el.play().catch(() => undefined); // autoplay restrictions: the user's next click resumes
    } else {
      el.pause();
    }
  }, [isPlaying]);

  /** Seek to the current target once the media is ready (initial mount of a clip). */
  const syncToTarget = () => {
    const el = ref.current;
    if (el && Math.abs(el.currentTime - targetRef.current) > PAUSED_TOLERANCE) el.currentTime = targetRef.current;
  };

  return { ref, syncToTarget };
}
