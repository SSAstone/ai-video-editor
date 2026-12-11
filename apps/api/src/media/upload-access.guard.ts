import { BadRequestException, CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { isUUID } from 'class-validator';
import { WorkspaceRole } from '@ai-video-studio/shared-types';
import { AccessService } from '../common/access/access.service';
import { AuthUser } from '../auth/auth.types';

/**
 * Runs BEFORE multer touches the request body: an unauthorised (or malformed) upload is rejected
 * without a single byte of the file being written to disk.
 */
@Injectable()
export class UploadAccessGuard implements CanActivate {
  constructor(private readonly access: AccessService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<{ user: AuthUser; query: Record<string, unknown> }>();
    const workspaceId = req.query.workspaceId;
    if (typeof workspaceId !== 'string' || !isUUID(workspaceId)) {
      throw new BadRequestException('workspaceId must be a UUID');
    }
    await this.access.assertWorkspaceAccess(req.user, workspaceId, WorkspaceRole.EDITOR);
    return true;
  }
}
