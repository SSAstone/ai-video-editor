'use client';

// Memory cache for generated filmstrip thumbnails: mediaUrl_start_duration -> dataUrl[]
const thumbnailCache = new Map<string, string[]>();
const pendingGenerations = new Map<string, Promise<string[]>>();

/**
 * Extracts a sequence of frame thumbnails from a video URL across its duration
 * for timeline filmstrip rendering.
 */
export async function getVideoThumbnails(
  mediaUrl: string,
  frameCount: number = 8,
  sourceStart: number = 0,
  duration: number = 10
): Promise<string[]> {
  if (!mediaUrl || typeof window === 'undefined') return [];

  const roundedStart = Math.floor(sourceStart * 10) / 10;
  const roundedDur = Math.floor(duration * 10) / 10;
  const cacheKey = `${mediaUrl}_${roundedStart}_${roundedDur}_${frameCount}`;

  if (thumbnailCache.has(cacheKey)) {
    return thumbnailCache.get(cacheKey)!;
  }

  if (pendingGenerations.has(cacheKey)) {
    return pendingGenerations.get(cacheKey)!;
  }

  const promise = new Promise<string[]>((resolve) => {
    const video = document.createElement('video');
    video.crossOrigin = 'anonymous';
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.src = mediaUrl;

    const canvas = document.createElement('canvas');
    canvas.width = 80;
    canvas.height = 45; // 16:9
    const ctx = canvas.getContext('2d');

    const frames: string[] = [];
    let currentIdx = 0;
    let isFinished = false;

    const cleanup = () => {
      if (isFinished) return;
      isFinished = true;
      video.pause();
      video.removeAttribute('src');
      video.load();
      pendingGenerations.delete(cacheKey);
    };

    const finish = (result: string[]) => {
      thumbnailCache.set(cacheKey, result);
      cleanup();
      resolve(result);
    };

    const getTargetTime = (idx: number) => {
      const step = duration / Math.max(frameCount, 1);
      const time = sourceStart + (idx + 0.5) * step;
      return Math.max(0, Math.min(time, (video.duration || sourceStart + duration) - 0.05));
    };

    const captureFrame = () => {
      if (isFinished) return;
      if (ctx) {
        try {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          const dataUrl = canvas.toDataURL('image/jpeg', 0.65);
          frames.push(dataUrl);
        } catch (err) {
          console.warn('Thumbnail capture error:', err);
        }
      }

      currentIdx++;
      if (currentIdx < frameCount) {
        video.currentTime = getTargetTime(currentIdx);
      } else {
        finish(frames);
      }
    };

    video.onloadeddata = () => {
      if (isFinished) return;
      video.currentTime = getTargetTime(0);
    };

    video.onseeked = () => {
      if (isFinished) return;
      captureFrame();
    };

    video.onerror = () => {
      finish(frames.length > 0 ? frames : []);
    };

    // Failsafe timeout after 3 seconds
    setTimeout(() => {
      if (!isFinished) {
        finish(frames.length > 0 ? frames : []);
      }
    }, 3000);
  });

  pendingGenerations.set(cacheKey, promise);
  return promise;
}

