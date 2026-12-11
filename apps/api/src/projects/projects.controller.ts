import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiResponse, WorkspaceRole } from '@ai-video-studio/shared-types';
import { ProjectsService } from './projects.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/auth.decorators';
import { AuthUser } from '../auth/auth.types';
import { AccessService } from '../common/access/access.service';
import { CreateProjectDto, SaveTimelineDto, UpdateProjectDto } from './dto/projects.dto';

@Controller('projects')
@UseGuards(JwtAuthGuard)
export class ProjectsController {
  constructor(
    private readonly projectsService: ProjectsService,
    private readonly access: AccessService
  ) {}

  @Get()
  async getProjects(@CurrentUser() user: AuthUser, @Query('workspaceId') workspaceId?: string): Promise<ApiResponse> {
    if (!workspaceId) throw new BadRequestException('workspaceId is required');
    await this.access.assertWorkspaceAccess(user, workspaceId, WorkspaceRole.VIEWER);
    return { success: true, data: await this.projectsService.getWorkspaceProjects(workspaceId) };
  }

  @Post()
  async createProject(@CurrentUser() user: AuthUser, @Body() dto: CreateProjectDto): Promise<ApiResponse> {
    await this.access.assertWorkspaceAccess(user, dto.workspaceId, WorkspaceRole.EDITOR);
    const project = await this.projectsService.createProject(user.id, dto);
    return { success: true, data: project, message: 'Project created successfully' };
  }

  @Get(':id')
  async getProject(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<ApiResponse> {
    const project = await this.access.assertProjectAccess(user, id, WorkspaceRole.VIEWER);
    return { success: true, data: project };
  }

  @Put(':id/timeline')
  async updateTimeline(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: SaveTimelineDto
  ): Promise<ApiResponse> {
    const project = await this.access.assertProjectAccess(user, id, WorkspaceRole.EDITOR);
    const result = await this.projectsService.updateTimeline(
      project,
      body.timeline,
      user.id,
      body.changeSummary,
      body.baseVersion
    );
    return { success: true, data: result, message: 'Timeline saved successfully' };
  }

  @Patch(':id')
  async updateMetadata(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() updates: UpdateProjectDto
  ): Promise<ApiResponse> {
    const project = await this.access.assertProjectAccess(user, id, WorkspaceRole.EDITOR);
    return { success: true, data: await this.projectsService.updateProjectMeta(project, updates), message: 'Project updated' };
  }

  @Delete(':id')
  async deleteProject(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<ApiResponse> {
    await this.access.assertProjectAccess(user, id, WorkspaceRole.ADMIN);
    await this.projectsService.deleteProject(id);
    return { success: true, message: 'Project deleted' };
  }

  @Post(':id/duplicate')
  async duplicateProject(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<ApiResponse> {
    const project = await this.access.assertProjectAccess(user, id, WorkspaceRole.EDITOR);
    const duplicated = await this.projectsService.duplicateProject(project, user.id);
    return { success: true, data: duplicated, message: 'Project duplicated successfully' };
  }

  @Get(':id/versions')
  async getVersions(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<ApiResponse> {
    await this.access.assertProjectAccess(user, id, WorkspaceRole.VIEWER);
    return { success: true, data: await this.projectsService.getProjectVersions(id) };
  }

  /** Restores an earlier editor version as a NEW version (history is never rewritten). */
  @Post(':id/versions/:version/restore')
  async restoreVersion(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('version', ParseIntPipe) version: number
  ): Promise<ApiResponse> {
    const project = await this.access.assertProjectAccess(user, id, WorkspaceRole.EDITOR);
    const snapshot = await this.projectsService.getVersion(id, version);
    const result = await this.projectsService.updateTimeline(
      project,
      snapshot.timeline,
      user.id,
      `Restored version ${version}`
    );
    return { success: true, data: result, message: `Restored version ${version}` };
  }

  @Get(':id/versions/:version')
  async getVersion(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('version', ParseIntPipe) version: number
  ): Promise<ApiResponse> {
    await this.access.assertProjectAccess(user, id, WorkspaceRole.VIEWER);
    return { success: true, data: await this.projectsService.getVersion(id, version) };
  }
}
