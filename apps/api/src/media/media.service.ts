import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { and, desc, eq, sql } from 'drizzle-orm';
import * as fs from 'fs';
import * as path from 'path';
import { v4 as uuidv4 } from 'uuid';
import {
  MediaQueuePayload,
  MediaStatus,
  MediaType,
  QUEUE_MEDIA,
  sanitizeFilename,
  validateUpload,
} from '@ai-video-studio/shared-types';
import { DatabaseService } from '../database/database.service';
import { folders, mediaAssets, projects } from '../database/schema';
import { StorageService } from '../storage/storage.service';
import { BillingService } from '../billing/billing.service';
import { AuthUser } from '../auth/auth.types';

/** multer decodes multipart filenames as latin1; recover the real UTF-8 name. */
export function decodeOriginalName(name: string): string {
  return Buffer.from(name, 'latin1').toString('utf8');
}

type MediaRow = typeof mediaAssets.$inferSelect;

@Injectable()
export class MediaService {
  private readonly logger = new Logger(MediaService.name);

  constructor(
    private readonly databaseService: DatabaseService,
    private readonly storage: StorageService,
    private readonly billing: BillingService,
    @InjectQueue(QUEUE_MEDIA) private readonly mediaQueue: Queue<MediaQueuePayload>
  ) {}

  private get db() {
    return this.databaseService.db;
  }

  async processUpload(user: AuthUser, workspaceId: string, file: Express.Multer.File, folderId?: string) {
    const tempPath = file.path;
    let finalPath: string | null = null;
    let rowInserted = false;
    const mediaId = uuidv4();
    try {
      const originalName = sanitizeFilename(decodeOriginalName(file.originalname));
      const validation = validateUpload(originalName, file.mimetype);
      if (!validation.ok) throw new ForbiddenException(validation.reason);

      await this.assertQuota(workspaceId, file.size);

      if (folderId) {
        const [folder] = await this.db
          .select({ id: folders.id })
          .from(folders)
          .where(and(eq(folders.id, folderId), eq(folders.workspaceId, workspaceId)))
          .limit(1);
        if (!folder) throw new NotFoundException('Folder not found in this workspace');
      }

      const storageKey = `uploads/${workspaceId}/${mediaId}.${validation.ext}`;
      finalPath = this.storage.getLocalPath(storageKey);
      await fs.promises.mkdir(path.dirname(finalPath), { recursive: true });
      await fs.promises.rename(tempPath, finalPath); // same volume => atomic

      const [asset] = await this.db
        .insert(mediaAssets)
        .values({
          id: mediaId,
          workspaceId,
          folderId: folderId ?? null,
          name: path.parse(originalName).name.slice(0, 255) || 'untitled',
          originalFilename: originalName,
          type: validation.type,
          mimeType: file.mimetype.toLowerCase(),
          sizeBytes: file.size,
          storageKey,
          url: await this.storage.getUrl(storageKey),
          status: MediaStatus.PROCESSING,
          metadata: {},
        })
        .returning();
      rowInserted = true;

      try {
        await this.mediaQueue.add(
          'process',
          { mediaId },
          {
            jobId: mediaId,
            attempts: 3,
            backoff: { type: 'exponential', delay: 2000 },
            removeOnComplete: { age: 3600, count: 1000 },
            removeOnFail: { age: 7 * 24 * 3600 },
          }
        );
      } catch (err) {
        this.logger.error(`Could not enqueue media ${mediaId}: ${(err as Error).message}`);
        throw new ServiceUnavailableException('Media processing queue is unavailable, please retry');
      }

      await this.billing.recordUsage(workspaceId, 'storage_bytes', file.size, 'bytes').catch((err: Error) => {
        this.logger.warn(`Could not record storage usage: ${err.message}`);
      });
      return asset;
    } catch (err) {
      // roll back everything this request created
      if (rowInserted) await this.db.delete(mediaAssets).where(eq(mediaAssets.id, mediaId)).catch(() => undefined);
      if (finalPath) await fs.promises.rm(finalPath, { force: true }).catch(() => undefined);
      await fs.promises.rm(tempPath, { force: true }).catch(() => undefined);
      throw err;
    }
  }

  /** Throws 403 when adding `incomingBytes` would exceed the workspace plan's storage quota. */
  private async assertQuota(workspaceId: string, incomingBytes: number) {
    const { plan } = await this.billing.getSubscription(workspaceId);
    const [row] = await this.db
      .select({ used: sql<string>`coalesce(sum(${mediaAssets.sizeBytes}), 0)` })
      .from(mediaAssets)
      .where(eq(mediaAssets.workspaceId, workspaceId));
    const used = Number(row?.used ?? 0);
    const limit = plan.maxStorageMb * 1024 * 1024;
    if (used + incomingBytes > limit) {
      throw new ForbiddenException(
        `Storage quota exceeded: your ${plan.name} plan allows ${plan.maxStorageMb} MB (${Math.round(used / 1024 / 1024)} MB used)`
      );
    }
  }

  listWorkspaceMedia(workspaceId: string, type?: MediaType) {
    return this.db
      .select()
      .from(mediaAssets)
      .where(type ? and(eq(mediaAssets.workspaceId, workspaceId), eq(mediaAssets.type, type)) : eq(mediaAssets.workspaceId, workspaceId))
      .orderBy(desc(mediaAssets.createdAt));
  }

  async deleteMedia(asset: MediaRow) {
    const referencing = await this.db
      .select({ id: projects.id, name: projects.name })
      .from(projects)
      .where(and(eq(projects.workspaceId, asset.workspaceId), sql`${projects.timeline}::text like ${`%${asset.id}%`}`));
    if (referencing.length > 0) {
      throw new ConflictException(
        `Media is used by ${referencing.length} project(s): ${referencing.map((p) => p.name).join(', ')}. Remove it from the timeline first.`
      );
    }

    // drop a still-queued job so the worker does not pick up a deleted asset
    const job = await this.mediaQueue.getJob(asset.id).catch(() => undefined);
    if (job) await job.remove().catch(() => undefined);

    const deleted = await this.db.delete(mediaAssets).where(eq(mediaAssets.id, asset.id)).returning({ id: mediaAssets.id });
    if (deleted.length === 0) throw new NotFoundException('Media asset not found');

    for (const key of [asset.storageKey, `thumbnails/${asset.id}.jpg`]) {
      await this.storage.delete(key);
    }
  }
}
