import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { count, desc, eq } from 'drizzle-orm';
import { QUEUE_MEDIA, QUEUE_RENDER, UserRole } from '@ai-video-studio/shared-types';
import { DatabaseService } from '../database/database.service';
import { auditLogs, mediaAssets, projects, renderJobs, users, workspaces } from '../database/schema';

@Injectable()
export class AdminService {
  constructor(
    private readonly databaseService: DatabaseService,
    @InjectQueue(QUEUE_RENDER) private readonly renderQueue: Queue,
    @InjectQueue(QUEUE_MEDIA) private readonly mediaQueue: Queue
  ) {}

  private get db() {
    return this.databaseService.db;
  }

  async getSystemStats() {
    const total = async (table: typeof users | typeof workspaces | typeof projects | typeof renderJobs | typeof mediaAssets) => {
      const [row] = await this.db.select({ value: count() }).from(table);
      return Number(row.value);
    };
    const [totalUsers, totalWorkspaces, totalProjects, totalRenderJobs, totalMediaAssets] = await Promise.all([
      total(users),
      total(workspaces),
      total(projects),
      total(renderJobs),
      total(mediaAssets),
    ]);
    const [renderCounts, mediaCounts, renderWorkers, mediaWorkers] = await Promise.all([
      this.renderQueue.getJobCounts('waiting', 'active', 'failed', 'delayed'),
      this.mediaQueue.getJobCounts('waiting', 'active', 'failed', 'delayed'),
      this.renderQueue.getWorkers(),
      this.mediaQueue.getWorkers(),
    ]);
    return {
      totalUsers,
      totalWorkspaces,
      totalProjects,
      totalRenderJobs,
      totalMediaAssets,
      queues: { render: renderCounts, media: mediaCounts },
      activeWorkers: { render: renderWorkers.length, media: mediaWorkers.length },
      systemStatus: 'healthy',
    };
  }

  listUsers(limit = 50, offset = 0) {
    return this.db
      .select({
        id: users.id,
        email: users.email,
        fullName: users.fullName,
        role: users.role,
        isEmailVerified: users.isEmailVerified,
        createdAt: users.createdAt,
      })
      .from(users)
      .orderBy(desc(users.createdAt))
      .limit(Math.min(limit, 200))
      .offset(offset);
  }

  async setUserRole(actorId: string, userId: string, role: UserRole) {
    const [updated] = await this.db
      .update(users)
      .set({ role, updatedAt: new Date() })
      .where(eq(users.id, userId))
      .returning({ id: users.id, email: users.email, role: users.role });
    if (!updated) throw new NotFoundException('User not found');
    await this.audit(actorId, 'user.role_changed', 'user', userId, { role });
    return updated;
  }

  listRenderJobs(limit = 50) {
    return this.db.select().from(renderJobs).orderBy(desc(renderJobs.createdAt)).limit(Math.min(limit, 200));
  }

  listAuditLogs(limit = 100) {
    return this.db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(Math.min(limit, 500));
  }

  async audit(userId: string, action: string, resourceType: string, resourceId?: string, details?: Record<string, unknown>) {
    await this.db.insert(auditLogs).values({ userId, action, resourceType, resourceId, details });
  }
}
