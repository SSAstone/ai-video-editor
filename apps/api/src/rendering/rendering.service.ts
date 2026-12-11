import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import Redis from 'ioredis';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { v4 as uuidv4 } from 'uuid';
import { QUEUE_RENDER, RenderJobStatus, RenderQueuePayload, renderCancelKey } from '@ai-video-studio/shared-types';
import { Timeline, TimelineSchema } from '@ai-video-studio/video-schema';
import { DatabaseService } from '../database/database.service';
import { mediaAssets, projects, renderJobs } from '../database/schema';
import { BillingService } from '../billing/billing.service';
import { CreditsService } from '../billing/credits.service';
import { StorageService } from '../storage/storage.service';
import { RenderOptionsDto } from './dto/render.dto';

type ProjectRow = typeof projects.$inferSelect;
type RenderJobRow = typeof renderJobs.$inferSelect;

const CANCEL_KEY_TTL_SECONDS = 60 * 60;
const MAX_ATTEMPTS = 2;

/** Output length = end of the last clip on a visible track (must match the render worker). */
export function getTimelineDuration(timeline: Timeline): number {
  let end = 0;
  for (const track of timeline.tracks) {
    if (track.isVisible === false) continue;
    for (const clip of track.clips) end = Math.max(end, clip.start + clip.duration);
  }
  return end;
}

/** Public shape of a job: never exposes the (large) timeline snapshot stored in `options`. */
export function toJobDto(job: RenderJobRow) {
  const { timelineSnapshot: _snapshot, ...options } = (job.options ?? {}) as Record<string, unknown>;
  return {
    id: job.id,
    projectId: job.projectId,
    workspaceId: job.workspaceId,
    userId: job.userId,
    status: job.status as RenderJobStatus,
    progress: job.progress,
    currentFrame: job.currentFrame,
    totalFrames: job.totalFrames,
    options,
    outputStorageKey: job.outputStorageKey,
    outputUrl: job.outputUrl,
    outputSizeBytes: job.outputSizeBytes,
    errorMessage: job.errorMessage,
    creditsCharged: job.creditsCharged,
    attempts: job.attempts,
    startedAt: job.startedAt,
    completedAt: job.completedAt,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
  };
}

@Injectable()
export class RenderingService implements OnModuleDestroy {
  private readonly logger = new Logger(RenderingService.name);
  private redisClient?: Redis;

  constructor(
    private readonly databaseService: DatabaseService,
    private readonly config: ConfigService,
    private readonly billing: BillingService,
    private readonly credits: CreditsService,
    private readonly storage: StorageService,
    @InjectQueue(QUEUE_RENDER) private readonly queue: Queue<RenderQueuePayload>
  ) {}

  /** Plain Redis connection used for the cancel flag the worker polls. */
  private get redis(): Redis {
    this.redisClient ??= new Redis({
      host: this.config.getOrThrow<string>('REDIS_HOST'),
      port: this.config.getOrThrow<number>('REDIS_PORT'),
      password: this.config.get<string>('REDIS_PASSWORD') || undefined,
    });
    return this.redisClient;
  }

  async onModuleDestroy() {
    await this.redisClient?.quit();
  }

  private get db() {
    return this.databaseService.db;
  }

  /**
   * Validates the project's *saved* timeline, charges credits, persists the job and hands it to the
   * render worker. Rendering itself never happens in this process.
   */
  /** Credit cost of rendering the project's saved timeline (same formula queueRender charges). */
  estimateCredits(project: ProjectRow) {
    const parsed = TimelineSchema.safeParse(project.timeline);
    const duration = parsed.success ? getTimelineDuration(parsed.data) : 0;
    const perMinute = this.config.get<number>('RENDER_CREDITS_PER_MINUTE') ?? 5;
    return { durationSeconds: duration, credits: duration > 0 ? Math.max(1, Math.ceil((duration / 60) * perMinute)) : 0 };
  }

  async queueRender(project: ProjectRow, userId: string, options: RenderOptionsDto, idempotencyKey?: string) {
    if (idempotencyKey) {
      const existing = await this.findByIdempotencyKey(project.id, idempotencyKey);
      if (existing) return toJobDto(existing);
    }

    const parsed = TimelineSchema.safeParse(project.timeline);
    if (!parsed.success) {
      throw new BadRequestException(
        `The saved timeline is invalid: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`
      );
    }
    const timeline = parsed.data;
    const duration = getTimelineDuration(timeline);
    if (!(duration > 0)) throw new BadRequestException('The saved timeline has no clips - add media and save before exporting');

    await this.assertMediaRenderable(project.workspaceId, timeline);
    await this.billing.assertResolutionAllowed(project.workspaceId, Math.max(options.width, options.height));

    const perMinute = this.config.get<number>('RENDER_CREDITS_PER_MINUTE') ?? 5;
    const credits = Math.max(1, Math.ceil((duration / 60) * perMinute));

    const jobId = uuidv4();
    const [inserted] = await this.db
      .insert(renderJobs)
      .values({
        id: jobId,
        projectId: project.id,
        workspaceId: project.workspaceId,
        userId,
        status: RenderJobStatus.QUEUED,
        options: { ...options, timelineSnapshot: timeline, timelineVersion: timeline.version },
        idempotencyKey: idempotencyKey ?? null,
        creditsCharged: credits,
      })
      .onConflictDoNothing()
      .returning();
    if (!inserted) {
      // lost a race against a concurrent request with the same idempotency key
      const existing = idempotencyKey ? await this.findByIdempotencyKey(project.id, idempotencyKey) : undefined;
      if (existing) return toJobDto(existing);
      throw new ConflictException('Could not create the render job, please retry');
    }

    try {
      await this.credits.charge(project.workspaceId, credits, 'render_deduction', `Render "${project.name}"`, jobId);
    } catch (err) {
      await this.db.delete(renderJobs).where(eq(renderJobs.id, jobId));
      throw err; // 402 InsufficientCreditsException
    }

    try {
      await this.queue.add(
        'render',
        { jobId },
        {
          jobId,
          attempts: MAX_ATTEMPTS,
          backoff: { type: 'exponential', delay: 5000 },
          removeOnComplete: { age: 60 * 60, count: 200 },
          removeOnFail: { age: 24 * 60 * 60, count: 500 },
        }
      );
    } catch (err) {
      const message = `Could not enqueue render job: ${(err as Error).message}`;
      this.logger.error(message);
      await this.db
        .update(renderJobs)
        .set({ status: RenderJobStatus.FAILED, errorMessage: message, completedAt: new Date(), updatedAt: new Date() })
        .where(eq(renderJobs.id, jobId));
      await this.credits.refund(project.workspaceId, credits, 'render_refund', 'Refund: render could not be queued', jobId);
      throw new ConflictException('The render queue is unavailable, your credits were refunded. Please try again.');
    }

    return toJobDto(inserted);
  }

  async getJob(job: RenderJobRow) {
    return toJobDto(job);
  }

  async getProjectJobs(projectId: string) {
    const rows = await this.db
      .select()
      .from(renderJobs)
      .where(eq(renderJobs.projectId, projectId))
      .orderBy(desc(renderJobs.createdAt))
      .limit(50);
    return rows.map(toJobDto);
  }

  /**
   * Cancels a job. Queued jobs that never started are removed from the queue and refunded; running
   * jobs are signalled through Redis and the worker aborts ffmpeg within about a second.
   */
  async cancelJob(job: RenderJobRow) {
    if (job.status === RenderJobStatus.CANCELLED) return { job: toJobDto(job), cancelled: true };
    if (job.status === RenderJobStatus.COMPLETED || job.status === RenderJobStatus.FAILED) {
      throw new ConflictException(`Render job already ${job.status.toLowerCase()}`);
    }

    await this.redis.set(renderCancelKey(job.id), '1', 'EX', CANCEL_KEY_TTL_SECONDS);

    const queued = await this.queue.getJob(job.id);
    if (queued) {
      const state = await queued.getState();
      if (state === 'waiting' || state === 'delayed' || state === 'prioritized') {
        await queued.remove().catch((e: Error) => this.logger.warn(`Could not remove queued job ${job.id}: ${e.message}`));
      }
    }

    // Never started => cancel right here and refund; otherwise the worker finishes the cancellation.
    const [cancelled] = await this.db
      .update(renderJobs)
      .set({ status: RenderJobStatus.CANCELLED, errorMessage: 'Cancelled by user', completedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(renderJobs.id, job.id), inArray(renderJobs.status, [RenderJobStatus.QUEUED]), isNull(renderJobs.startedAt)))
      .returning();
    if (cancelled) {
      await this.credits.refund(job.workspaceId, job.creditsCharged, 'render_refund', 'Refund: render cancelled before start', job.id);
      return { job: toJobDto(cancelled), cancelled: true };
    }

    const [current] = await this.db.select().from(renderJobs).where(eq(renderJobs.id, job.id)).limit(1);
    if (!current) throw new NotFoundException('Render job not found');
    return { job: toJobDto(current), cancelled: current.status === RenderJobStatus.CANCELLED };
  }

  private async findByIdempotencyKey(projectId: string, key: string) {
    const [row] = await this.db
      .select()
      .from(renderJobs)
      .where(and(eq(renderJobs.projectId, projectId), eq(renderJobs.idempotencyKey, key)))
      .limit(1);
    return row;
  }

  /** Every referenced media asset must exist in the workspace, be READY and have its file on disk. */
  private async assertMediaRenderable(workspaceId: string, timeline: Timeline) {
    const expected = new Map<string, Set<string>>();
    for (const track of timeline.tracks) {
      if (track.isVisible === false) continue;
      for (const clip of track.clips) {
        if (clip.type === 'text') continue;
        if (!clip.mediaId) throw new BadRequestException(`Clip "${clip.name}" has no media attached`);
        if (!expected.has(clip.mediaId)) expected.set(clip.mediaId, new Set());
        expected.get(clip.mediaId)!.add(clip.type);
      }
    }
    if (expected.size === 0) return;

    const rows = await this.db
      .select()
      .from(mediaAssets)
      .where(and(inArray(mediaAssets.id, [...expected.keys()]), eq(mediaAssets.workspaceId, workspaceId)));
    const byId = new Map(rows.map((r) => [r.id, r]));
    const problems: string[] = [];
    for (const [mediaId, clipTypes] of expected) {
      const asset = byId.get(mediaId);
      if (!asset) {
        problems.push(`media ${mediaId} not found in this workspace`);
        continue;
      }
      if (asset.status !== 'READY') problems.push(`"${asset.name}" is not ready (${asset.status})`);
      const type = asset.type.toUpperCase();
      for (const ct of clipTypes) {
        const ok =
          (ct === 'video' && type === 'VIDEO') ||
          (ct === 'image' && type === 'IMAGE') ||
          (ct === 'audio' && (type === 'AUDIO' || type === 'VIDEO'));
        if (!ok) problems.push(`"${asset.name}" is ${type.toLowerCase()} but used as a ${ct} clip`);
      }
      if (asset.status === 'READY' && !(await this.storage.exists(asset.storageKey))) {
        problems.push(`the file for "${asset.name}" is missing from storage`);
      }
    }
    if (problems.length) throw new BadRequestException(`Cannot render: ${problems.slice(0, 5).join('; ')}`);
  }
}
