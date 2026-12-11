import { Body, Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiResponse, WorkspaceRole } from '@ai-video-studio/shared-types';
import { IsString, MaxLength, MinLength } from 'class-validator';
import { WorkspacesService } from './workspaces.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/auth.decorators';
import { AuthUser } from '../auth/auth.types';
import { AccessService } from '../common/access/access.service';

class CreateWorkspaceDto {
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name!: string;
}

@Controller('workspaces')
@UseGuards(JwtAuthGuard)
export class WorkspacesController {
  constructor(
    private readonly workspacesService: WorkspacesService,
    private readonly access: AccessService
  ) {}

  @Get()
  async getMyWorkspaces(@CurrentUser() user: AuthUser): Promise<ApiResponse> {
    return { success: true, data: await this.workspacesService.getUserWorkspaces(user.id) };
  }

  @Post()
  async createWorkspace(@CurrentUser() user: AuthUser, @Body() dto: CreateWorkspaceDto): Promise<ApiResponse> {
    const ws = await this.workspacesService.createWorkspace(user.id, dto.name);
    return { success: true, data: ws, message: 'Workspace created successfully' };
  }

  @Get(':id')
  async getWorkspace(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<ApiResponse> {
    await this.access.assertWorkspaceAccess(user, id, WorkspaceRole.VIEWER);
    return { success: true, data: await this.workspacesService.getWorkspaceById(id) };
  }

  @Get(':id/members')
  async getMembers(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<ApiResponse> {
    await this.access.assertWorkspaceAccess(user, id, WorkspaceRole.VIEWER);
    return { success: true, data: await this.workspacesService.getWorkspaceMembers(id) };
  }
}
