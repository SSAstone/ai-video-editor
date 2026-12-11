import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiResponse, WorkspaceRole } from '@ai-video-studio/shared-types';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/auth.decorators';
import { AuthUser } from '../auth/auth.types';
import { AccessService } from '../common/access/access.service';
import { RenderingService } from './rendering.service';
import { QueueRenderDto } from './dto/render.dto';

@Controller('render')
@UseGuards(JwtAuthGuard)
export class RenderingController {
  constructor(
    private readonly renderingService: RenderingService,
    private readonly access: AccessService
  ) {}

  @Get('estimate')
  async estimate(@CurrentUser() user: AuthUser, @Query('projectId', ParseUUIDPipe) projectId: string): Promise<ApiResponse> {
    const project = await this.access.assertProjectAccess(user, projectId, WorkspaceRole.VIEWER);
    return { success: true, data: this.renderingService.estimateCredits(project) };
  }

  @Post('projects/:projectId')
  async queueRender(
    @CurrentUser() user: AuthUser,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: QueueRenderDto
  ): Promise<ApiResponse> {
    const project = await this.access.assertProjectAccess(user, projectId, WorkspaceRole.EDITOR);
    const job = await this.renderingService.queueRender(project, user.id, dto.options, dto.idempotencyKey);
    return { success: true, data: job, message: 'Render job queued' };
  }

  @Get('projects/:projectId/jobs')
  async getProjectJobs(
    @CurrentUser() user: AuthUser,
    @Param('projectId', ParseUUIDPipe) projectId: string
  ): Promise<ApiResponse> {
    await this.access.assertProjectAccess(user, projectId, WorkspaceRole.VIEWER);
    return { success: true, data: await this.renderingService.getProjectJobs(projectId) };
  }

  @Get('jobs/:jobId')
  async getJob(@CurrentUser() user: AuthUser, @Param('jobId', ParseUUIDPipe) jobId: string): Promise<ApiResponse> {
    const job = await this.access.assertRenderJobAccess(user, jobId, WorkspaceRole.VIEWER);
    return { success: true, data: await this.renderingService.getJob(job) };
  }

  @Post('jobs/:jobId/cancel')
  @HttpCode(200)
  async cancelJob(@CurrentUser() user: AuthUser, @Param('jobId', ParseUUIDPipe) jobId: string): Promise<ApiResponse> {
    const job = await this.access.assertRenderJobAccess(user, jobId, WorkspaceRole.EDITOR);
    const result = await this.renderingService.cancelJob(job);
    return {
      success: true,
      data: result.job,
      message: result.cancelled ? 'Render job cancelled' : 'Cancellation requested; the render will stop shortly',
    };
  }
}
