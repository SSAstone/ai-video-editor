import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { UserRole, WorkspaceRole } from '@ai-video-studio/shared-types';
import { DatabaseService } from '../../database/database.service';
import { mediaAssets, projects, renderJobs, workspaceMembers } from '../../database/schema';
import { AuthUser } from '../../auth/auth.types';

const ROLE_RANK: Record<WorkspaceRole, number> = {
  [WorkspaceRole.VIEWER]: 1,
  [WorkspaceRole.EDITOR]: 2,
  [WorkspaceRole.ADMIN]: 3,
  [WorkspaceRole.OWNER]: 4,
};

/**
 * Central workspace-scoped authorization. Every project / media / render / AI endpoint resolves
 * its resource through here so a user can never touch another workspace's data by guessing ids.
 * Resources the caller cannot access are reported as 404 (not 403) to avoid leaking existence.
 */
@Injectable()
export class AccessService {
  constructor(private readonly databaseService: DatabaseService) {}

  private get db() {
    return this.databaseService.db;
  }

  async getWorkspaceRole(user: AuthUser, workspaceId: string): Promise<WorkspaceRole | null> {
    if (user.role === UserRole.SUPER_ADMIN) return WorkspaceRole.OWNER;
    const [member] = await this.db
      .select({ role: workspaceMembers.role })
      .from(workspaceMembers)
      .where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, user.id)))
      .limit(1);
    return (member?.role as WorkspaceRole) ?? null;
  }

  async assertWorkspaceAccess(user: AuthUser, workspaceId: string, min: WorkspaceRole = WorkspaceRole.VIEWER) {
    const role = await this.getWorkspaceRole(user, workspaceId);
    if (!role) throw new ForbiddenException('You do not have access to this workspace');
    if (ROLE_RANK[role] < ROLE_RANK[min]) {
      throw new ForbiddenException(`This action requires the ${min} role`);
    }
    return role;
  }

  async assertProjectAccess(user: AuthUser, projectId: string, min: WorkspaceRole = WorkspaceRole.VIEWER) {
    const [project] = await this.db.select().from(projects).where(eq(projects.id, projectId)).limit(1);
    if (!project) throw new NotFoundException('Project not found');
    await this.assertResourceRole(user, project.workspaceId, min, 'Project');
    return project;
  }

  async assertMediaAccess(user: AuthUser, mediaId: string, min: WorkspaceRole = WorkspaceRole.VIEWER) {
    const [asset] = await this.db.select().from(mediaAssets).where(eq(mediaAssets.id, mediaId)).limit(1);
    if (!asset) throw new NotFoundException('Media asset not found');
    await this.assertResourceRole(user, asset.workspaceId, min, 'Media asset');
    return asset;
  }

  async assertRenderJobAccess(user: AuthUser, jobId: string, min: WorkspaceRole = WorkspaceRole.VIEWER) {
    const [job] = await this.db.select().from(renderJobs).where(eq(renderJobs.id, jobId)).limit(1);
    if (!job) throw new NotFoundException('Render job not found');
    await this.assertResourceRole(user, job.workspaceId, min, 'Render job');
    return job;
  }

  private async assertResourceRole(user: AuthUser, workspaceId: string, min: WorkspaceRole, label: string) {
    const role = await this.getWorkspaceRole(user, workspaceId);
    if (!role) throw new NotFoundException(`${label} not found`);
    if (ROLE_RANK[role] < ROLE_RANK[min]) {
      throw new ForbiddenException(`This action requires the ${min} role`);
    }
  }
}
