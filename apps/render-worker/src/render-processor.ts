import * as fs from 'fs';
import * as path from 'path';
import { Job, UnrecoverableError } from 'bullmq';
import type Redis from 'ioredis';
import { eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { mediaAssets, renderJobs } from '@ai-video-studio/database';
import type { Database } from '@ai-video-studio/database';
import { TimelineSchema } from '@ai-video-studio/video-schema';
import type { Timeline } from '@ai-video-studio/video-schema';
import {
  REDIS_EVENTS_CHANNEL,
  RenderQueuePayload,
  WorkerEvent,
  renderCancelKey,
} from '@ai-video-studio/shared-types';
import type { WorkerConfig } from './config';
import { QUALITY_PRESETS, RenderBuildError, ResolvedMedia, buildRenderCommand } from './filter-graph';
import { runFfmpeg } from './ffmpeg-runner';
import { probeFile } from './probe';
import {
  RenderJobRow,
  markCancelled,
  markCompleted,
  markFailed,
  markProcessing,
  markRetrying,
  updateProgress,
} from './job-state';

export interface ProcessorContext {
  db: Database;
  redis: Redis;
  config: WorkerConfig;
  log: (message: string) => void;
}

const optionsSchema = z.object({
  width: z.number().int().min(16).max(7680),
  height: z.number().int().min(16).max(4320),
  fps: z.number().int().min(1).max(120),
  quality: z.enum(['fast', 'balanced', 'high']).default('balanced'),
  bitrateKbps: z.number().int().positive().optional(),
  audioBitrateKbps: z.number().int().positive().default(192),
  timelineSnapshot: z.unknown(),
});

/** Error that must not be retried (bad input, missing files, invalid timeline). */
class PermanentRenderError extends UnrecoverableError {}

async function publish(redis: Redis, event: WorkerEvent) {
  try {
    await redis.publish(REDIS_EVENTS_CHANNEL, JSON.stringify(event));
  } catch {
    // realtime events are best effort; the DB is the source of truth
  }
}

function insideDir(root: string, candidate: string): boolean {
  const rel = path.relative(root, candidate);
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
}

async function resolveMedia(ctx: ProcessorContext, job: RenderJobRow, timeline: Timeline) {
  const ids = new Set<string>();
  for (const track of timeline.tracks) {
    if (track.isVisible === false) continue;
    for (const clip of track.clips) {
      if (clip.type === 'text') continue;
      if (!clip.mediaId) throw new PermanentRenderError(`Clip "${clip.name}" (${clip.id}) has no mediaId`);
      ids.add(clip.mediaId);
    }
  }
  const resolved: Record<string, ResolvedMedia> = {};
  if (ids.size === 0) return resolved;

  const rows = await ctx.db.select().from(mediaAssets).where(inArray(mediaAssets.id, [...ids]));
  const byId = new Map(rows.map((r) => [r.id, r]));
  for (const id of ids) {
    const asset = byId.get(id);
    if (!asset) throw new PermanentRenderError(`Media asset ${id} no longer exists`);
    if (asset.workspaceId !== job.workspaceId) {
      throw new PermanentRenderError(`Media asset ${id} does not belong to this workspace`);
    }
    if (asset.status !== 'READY') {
      throw new PermanentRenderError(`Media "${asset.name}" is not ready (status ${asset.status})`);
    }
    const file = path.resolve(ctx.config.storageRoot, asset.storageKey);
    if (!insideDir(ctx.config.storageRoot, file)) {
      throw new PermanentRenderError(`Media "${asset.name}" has an invalid storage key`);
    }
    if (!fs.existsSync(file)) {
      throw new PermanentRenderError(`Source file for media "${asset.name}" is missing on disk (${asset.storageKey})`);
    }
    let probe;
    try {
      probe = await probeFile(ctx.config.ffprobePath, file);
    } catch (e) {
      throw new PermanentRenderError(`Media "${asset.name}" is unreadable: ${(e as Error).message}`);
    }
    const type = asset.type.toUpperCase();
    const kind: ResolvedMedia['kind'] = type === 'IMAGE' ? 'image' : type === 'AUDIO' ? 'audio' : 'video';
    resolved[id] = { path: file, kind, hasVideo: probe.hasVideo, hasAudio: probe.hasAudio };
  }
  return resolved;
}

async function moveFile(from: string, to: string) {
  try {
    await fs.promises.rename(from, to);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw e;
    await fs.promises.copyFile(from, to);
    await fs.promises.unlink(from);
  }
}

export async function processRenderJob(ctx: ProcessorContext, bullJob: Job<RenderQueuePayload>): Promise<void> {
  const { db, redis, config } = ctx;
  const jobId = bullJob.data.jobId;
  const attempt = bullJob.attemptsMade + 1;
  const maxAttempts = bullJob.opts.attempts ?? 1;

  const [job] = await db.select().from(renderJobs).where(eq(renderJobs.id, jobId)).limit(1);
  if (!job) throw new UnrecoverableError(`Render job ${jobId} does not exist`);
  if (!['QUEUED', 'PROCESSING'].includes(job.status)) {
    ctx.log(`[${jobId}] already ${job.status}, skipping`);
    return;
  }
  if (await redis.exists(renderCancelKey(jobId))) {
    const cancelled = await markCancelled(db, jobId);
    if (cancelled) {
      await publish(redis, {
        type: 'render.failed',
        payload: { jobId, projectId: job.projectId, message: 'Cancelled by user', cancelled: true },
      });
    }
    return;
  }
  if (!(await markProcessing(db, jobId, attempt))) {
    ctx.log(`[${jobId}] could not claim job (state changed), skipping`);
    return;
  }

  const tempDir = path.join(config.storageRoot, 'temp', 'renders', jobId);
  const rendersDir = path.join(config.storageRoot, 'renders');
  const storageKey = `renders/${jobId}.mp4`;
  const finalPath = path.join(config.storageRoot, storageKey);
  const tempOutput = path.join(tempDir, 'output.mp4');

  const abort = new AbortController();
  let cancelTimer: NodeJS.Timeout | undefined;

  try {
    await fs.promises.rm(tempDir, { recursive: true, force: true });
    await fs.promises.mkdir(tempDir, { recursive: true });
    await fs.promises.mkdir(rendersDir, { recursive: true });

    // --- load + validate everything from the database --------------------------------------
    const opts = optionsSchema.safeParse(job.options);
    if (!opts.success) throw new PermanentRenderError(`Invalid render options: ${opts.error.issues[0]?.message}`);
    const tl = TimelineSchema.safeParse(opts.data.timelineSnapshot);
    if (!tl.success) {
      throw new PermanentRenderError(
        `Stored timeline is invalid: ${tl.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`
      );
    }
    const timeline = tl.data;
    const media = await resolveMedia(ctx, job, timeline);

    const quality = QUALITY_PRESETS[opts.data.quality];
    const plan = (() => {
      try {
        return buildRenderCommand({
          timeline,
          settings: {
            width: opts.data.width,
            height: opts.data.height,
            fps: opts.data.fps,
            crf: quality.crf,
            preset: quality.preset,
            videoBitrateKbps: opts.data.bitrateKbps,
            audioBitrateKbps: opts.data.audioBitrateKbps,
          },
          media,
          fontPath: config.fontPath,
          textDir: tempDir,
          outputPath: tempOutput,
        });
      } catch (e) {
        if (e instanceof RenderBuildError) throw new PermanentRenderError(e.message);
        throw e;
      }
    })();
    for (const w of plan.warnings) {
      ctx.log(`[${jobId}] WARNING: ${w}`);
      await bullJob.log(`WARNING: ${w}`);
    }
    await Promise.all(plan.textFiles.map((f) => fs.promises.writeFile(f.path, f.content, 'utf8')));

    // --- run ffmpeg with progress + cooperative cancellation -------------------------------
    cancelTimer = setInterval(() => {
      redis
        .exists(renderCancelKey(jobId))
        .then((n) => {
          if (n > 0) abort.abort();
        })
        .catch(() => undefined);
    }, config.cancelPollMs);

    let lastWrite = 0;
    let lastPercent = -1;
    const startedMs = Date.now();
    const result = await runFfmpeg(config.ffmpegPath, plan.args, {
      signal: abort.signal,
      onProgress: (p) => {
        const percent = Math.min(99, Math.floor((p.outTimeSec / plan.durationSec) * 100));
        const now = Date.now();
        if (percent === lastPercent || now - lastWrite < config.progressIntervalMs) return;
        lastWrite = now;
        lastPercent = percent;
        const elapsed = (now - startedMs) / 1000;
        const eta = p.outTimeSec > 0 ? Math.max(0, Math.round((elapsed / p.outTimeSec) * (plan.durationSec - p.outTimeSec))) : 0;
        void updateProgress(db, jobId, percent, p.frame, plan.totalFrames).catch(() => undefined);
        void publish(redis, {
          type: 'render.progress',
          payload: {
            jobId,
            projectId: job.projectId,
            progress: percent,
            currentFrame: p.frame,
            totalFrames: plan.totalFrames,
            fps: p.fps,
            etaSeconds: eta,
          },
        });
      },
    });

    if (result.cancelled || abort.signal.aborted) {
      const cancelled = await markCancelled(db, jobId);
      ctx.log(`[${jobId}] cancelled while rendering`);
      if (cancelled) {
        await publish(redis, {
          type: 'render.failed',
          payload: { jobId, projectId: job.projectId, message: 'Cancelled by user', cancelled: true },
        });
      }
      return;
    }
    if (result.exitCode !== 0) {
      throw new Error(`ffmpeg exited with code ${result.exitCode}: ${result.stderrTail.trim().slice(-1200)}`);
    }

    const stat = await fs.promises.stat(tempOutput).catch(() => null);
    if (!stat || stat.size === 0) throw new Error('ffmpeg finished but produced no output file');

    // --- publish output (re-run overwrites; rename is atomic on the same filesystem) -------
    await moveFile(tempOutput, finalPath);
    const completed = await markCompleted(db, job, {
      storageKey,
      url: `/storage/${storageKey}`,
      sizeBytes: stat.size,
      durationSec: plan.durationSec,
      totalFrames: plan.totalFrames,
      warnings: plan.warnings,
    });
    if (!completed) {
      // lost a race with a cancel that landed right at the end
      await fs.promises.rm(finalPath, { force: true });
      return;
    }
    ctx.log(`[${jobId}] completed (${stat.size} bytes, ${plan.durationSec.toFixed(2)}s)`);
    await publish(redis, {
      type: 'render.completed',
      payload: { jobId, projectId: job.projectId, outputUrl: `/storage/${storageKey}`, outputSizeBytes: stat.size },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const permanent = err instanceof UnrecoverableError;
    ctx.log(`[${jobId}] attempt ${attempt}/${maxAttempts} failed: ${message}`);
    await fs.promises.rm(finalPath, { force: true }).catch(() => undefined);
    if (!permanent && attempt < maxAttempts) {
      await markRetrying(db, jobId, message);
      throw err;
    }
    const failed = await markFailed(db, jobId, message);
    if (failed) {
      await publish(redis, {
        type: 'render.failed',
        payload: { jobId, projectId: job.projectId, message, cancelled: false },
      });
    }
    throw permanent ? err : new UnrecoverableError(message);
  } finally {
    if (cancelTimer) clearInterval(cancelTimer);
    await fs.promises.rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/**
 * Safety net for failures that happen outside processRenderJob (e.g. a stalled job that exhausted
 * its retries): make sure the DB row ends up FAILED and credits are refunded. Idempotent.
 */
export async function finalizeExternalFailure(ctx: ProcessorContext, jobId: string, message: string) {
  const failed = await markFailed(ctx.db, jobId, message);
  if (failed) {
    await publish(ctx.redis, {
      type: 'render.failed',
      payload: { jobId, projectId: failed.projectId, message, cancelled: false },
    });
  }
}
