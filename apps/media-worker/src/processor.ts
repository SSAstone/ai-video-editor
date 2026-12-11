import * as fs from 'fs';
import * as path from 'path';
import { eq } from 'drizzle-orm';
import type { Job } from 'bullmq';
import { mediaAssets, type Database } from '@ai-video-studio/database';
import {
  MediaMetadata,
  MediaQueuePayload,
  MediaStatus,
  MediaType,
  WorkerEvent,
} from '@ai-video-studio/shared-types';
import type { WorkerConfig } from './config';
import { interpretProbe, MediaValidationError, runFfprobe } from './probe';
import { computeWaveformPeaks } from './peaks';
import { generateThumbnail } from './thumbnail';

export interface ProcessorDeps {
  db: Database;
  config: WorkerConfig;
  publish: (event: WorkerEvent) => Promise<void>;
  log: (message: string) => void;
}

export type ProcessOutcome = 'ready' | 'failed' | 'skipped';

export function thumbnailKey(mediaId: string): string {
  return `thumbnails/${mediaId}.jpg`;
}

/** Resolves a storage key inside the storage root; refuses anything that escapes it. */
export function resolveInsideRoot(root: string, key: string): string {
  const full = path.resolve(root, key);
  if (full !== root && !full.startsWith(root + path.sep)) throw new MediaValidationError('Invalid storage key');
  return full;
}

export function createProcessor(deps: ProcessorDeps) {
  const { db, config, publish, log } = deps;

  async function markFailed(mediaId: string, workspaceId: string, message: string, removeFiles: boolean, storageKey: string) {
    if (removeFiles) {
      await fs.promises.rm(resolveInsideRoot(config.storageRoot, storageKey), { force: true }).catch(() => undefined);
      await fs.promises.rm(resolveInsideRoot(config.storageRoot, thumbnailKey(mediaId)), { force: true }).catch(() => undefined);
    }
    const updated = await db
      .update(mediaAssets)
      .set({ status: MediaStatus.FAILED, errorMessage: message.slice(0, 1000), thumbnailUrl: null, updatedAt: new Date() })
      .where(eq(mediaAssets.id, mediaId))
      .returning({ id: mediaAssets.id });
    if (updated.length > 0) await publish({ type: 'media.failed', payload: { mediaId, workspaceId, message } });
    log(`[media ${mediaId}] FAILED: ${message}`);
  }

  return async function processMediaJob(job: Job<MediaQueuePayload>): Promise<ProcessOutcome> {
    const { mediaId } = job.data;
    const [asset] = await db.select().from(mediaAssets).where(eq(mediaAssets.id, mediaId)).limit(1);
    if (!asset) {
      log(`[media ${mediaId}] row no longer exists, skipping`);
      return 'skipped';
    }
    if (asset.status === MediaStatus.READY) return 'skipped';

    const type = asset.type as MediaType;
    try {
      const file = resolveInsideRoot(config.storageRoot, asset.storageKey);
      const stat = await fs.promises.stat(file).catch(() => null);
      if (!stat || !stat.isFile()) throw new MediaValidationError('Uploaded file is missing from storage');

      const probe = await runFfprobe(config.ffprobePath, file);
      const result = interpretProbe(probe, type, config.maxDurationSeconds);
      const metadata: MediaMetadata = { ...result.metadata };

      // Thumbnail (video frame / resized image). Audio has none.
      let thumbnailUrl: string | null = null;
      if (type === MediaType.VIDEO || type === MediaType.IMAGE) {
        const key = thumbnailKey(mediaId);
        await generateThumbnail(config.ffmpegPath, file, resolveInsideRoot(config.storageRoot, key), type, metadata.duration);
        thumbnailUrl = `/storage/${key}`;
      }

      // Real waveform from decoded PCM.
      if (result.hasAudio && type !== MediaType.IMAGE) {
        metadata.waveformPeaks = await computeWaveformPeaks(config.ffmpegPath, file, result.audioDuration ?? metadata.duration!);
      }

      const updated = await db
        .update(mediaAssets)
        .set({ status: MediaStatus.READY, metadata, thumbnailUrl, errorMessage: null, updatedAt: new Date() })
        .where(eq(mediaAssets.id, mediaId))
        .returning({ id: mediaAssets.id });
      if (updated.length === 0) {
        // asset was deleted while processing: do not leave derived files behind
        await fs.promises.rm(resolveInsideRoot(config.storageRoot, thumbnailKey(mediaId)), { force: true });
        return 'skipped';
      }
      await publish({ type: 'media.ready', payload: { mediaId, workspaceId: asset.workspaceId } });
      log(`[media ${mediaId}] READY (${type})`);
      return 'ready';
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (err instanceof MediaValidationError) {
        await markFailed(mediaId, asset.workspaceId, message, true, asset.storageKey);
        return 'failed';
      }
      // Transient error: let BullMQ retry; only finalise the row once attempts are exhausted.
      const attempts = job.opts.attempts ?? 1;
      if (job.attemptsMade + 1 >= attempts) {
        await markFailed(mediaId, asset.workspaceId, `Processing failed: ${message}`, false, asset.storageKey);
      } else {
        log(`[media ${mediaId}] attempt ${job.attemptsMade + 1}/${attempts} failed: ${message}`);
      }
      throw err;
    }
  };
}
