import { Body, Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiResponse } from '@ai-video-studio/shared-types';
import { AiService } from './ai.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/auth.decorators';
import { AuthUser } from '../auth/auth.types';
import { GeneratePlanDto, GenerateSubtitlesDto } from './dto/ai.dto';

@Controller('ai')
@UseGuards(JwtAuthGuard)
export class AiController {
  constructor(private readonly aiService: AiService) {}

  @Post('projects/:projectId/plan')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async generatePlan(
    @CurrentUser() user: AuthUser,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: GeneratePlanDto
  ): Promise<ApiResponse> {
    const data = await this.aiService.generatePlan(user, projectId, dto);
    return { success: true, data, message: data.status === 'PLANNED' ? 'AI plan generated' : 'AI could not produce changes' };
  }

  @Post('projects/:projectId/subtitles')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async generateSubtitles(
    @CurrentUser() user: AuthUser,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: GenerateSubtitlesDto
  ): Promise<ApiResponse> {
    const data = await this.aiService.generateSubtitles(user, projectId, dto);
    return { success: true, data, message: data.status === 'PLANNED' ? 'Subtitle plan generated' : 'No subtitles produced' };
  }

  @Get('projects/:projectId/plans')
  async listPlans(
    @CurrentUser() user: AuthUser,
    @Param('projectId', ParseUUIDPipe) projectId: string
  ): Promise<ApiResponse> {
    return { success: true, data: await this.aiService.listPlans(user, projectId) };
  }

  @Get('projects/:projectId/plans/:planId')
  async getPlan(
    @CurrentUser() user: AuthUser,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('planId', ParseUUIDPipe) planId: string
  ): Promise<ApiResponse> {
    return { success: true, data: await this.aiService.getPlan(user, projectId, planId) };
  }

  @Post('projects/:projectId/plans/:planId/apply')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async applyPlan(
    @CurrentUser() user: AuthUser,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('planId', ParseUUIDPipe) planId: string
  ): Promise<ApiResponse> {
    const data = await this.aiService.applyPlan(user, projectId, planId);
    return { success: true, data, message: 'AI plan applied to the timeline' };
  }

  @Post('projects/:projectId/plans/:planId/reject')
  async rejectPlan(
    @CurrentUser() user: AuthUser,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('planId', ParseUUIDPipe) planId: string
  ): Promise<ApiResponse> {
    await this.aiService.rejectPlan(user, projectId, planId);
    return { success: true, message: 'AI plan rejected' };
  }
}
