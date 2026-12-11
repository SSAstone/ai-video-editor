import { Injectable, NotFoundException } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { WorkspaceRole } from '@ai-video-studio/shared-types';
import { DatabaseService, DbExecutor } from '../database/database.service';
import { users, workspaceMembers, workspaces } from '../database/schema';
import { BillingService } from '../billing/billing.service';

@Injectable()
export class WorkspacesService {
  constructor(
    private readonly databaseService: DatabaseService,
    private readonly billingService: BillingService
  ) {}

  private get db() {
    return this.databaseService.db;
  }

  getUserWorkspaces(userId: string) {
    return this.db
      .select({
        id: workspaces.id,
        name: workspaces.name,
        slug: workspaces.slug,
        creditBalance: workspaces.creditBalance,
        role: workspaceMembers.role,
        createdAt: workspaces.createdAt,
      })
      .from(workspaceMembers)
      .innerJoin(workspaces, eq(workspaceMembers.workspaceId, workspaces.id))
      .where(eq(workspaceMembers.userId, userId))
      .orderBy(workspaces.createdAt);
  }

  async getWorkspaceById(workspaceId: string) {
    const [workspace] = await this.db.select().from(workspaces).where(eq(workspaces.id, workspaceId)).limit(1);
    if (!workspace) throw new NotFoundException('Workspace not found');
    return workspace;
  }

  /** Creates workspace + owner membership + free subscription + welcome credits atomically. */
  async createWorkspaceInTx(tx: DbExecutor, userId: string, name: string) {
    const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'workspace';
    const slug = `${base}-${Math.random().toString(36).slice(2, 8)}`;
    const [ws] = await tx.insert(workspaces).values({ name, slug, ownerId: userId }).returning();
    await tx.insert(workspaceMembers).values({ workspaceId: ws.id, userId, role: WorkspaceRole.OWNER });
    await this.billingService.initWorkspaceBilling(tx, ws.id);
    return ws;
  }

  createWorkspace(userId: string, name: string) {
    return this.db.transaction((tx) => this.createWorkspaceInTx(tx as unknown as DbExecutor, userId, name.trim()));
  }

  getWorkspaceMembers(workspaceId: string) {
    return this.db
      .select({
        id: workspaceMembers.id,
        role: workspaceMembers.role,
        userId: users.id,
        email: users.email,
        fullName: users.fullName,
        avatarUrl: users.avatarUrl,
      })
      .from(workspaceMembers)
      .innerJoin(users, eq(workspaceMembers.userId, users.id))
      .where(eq(workspaceMembers.workspaceId, workspaceId));
  }
}
