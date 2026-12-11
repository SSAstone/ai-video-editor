import { Body, Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
import { ApiResponse, WorkspaceRole } from '@ai-video-studio/shared-types';
import { TemplatesService } from './templates.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/auth.decorators';
import { AuthUser } from '../auth/auth.types';
import { AccessService } from '../common/access/access.service';

class CreateFromTemplateDto {
  @IsUUID()
  workspaceId!: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  name?: string;
}

@Controller('templates')
@UseGuards(JwtAuthGuard)
export class TemplatesController {
  constructor(
    private readonly templatesService: TemplatesService,
    private readonly access: AccessService
  ) {}

  @Get()
  async getTemplates(): Promise<ApiResponse> {
    return { success: true, data: await this.templatesService.getTemplates() };
  }

  @Get(':id')
  async getTemplate(@Param('id', ParseUUIDPipe) id: string): Promise<ApiResponse> {
    return { success: true, data: await this.templatesService.getTemplate(id) };
  }

  @Post(':id/create-project')
  async createProject(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateFromTemplateDto
  ): Promise<ApiResponse> {
    await this.access.assertWorkspaceAccess(user, dto.workspaceId, WorkspaceRole.EDITOR);
    const project = await this.templatesService.createProjectFromTemplate(id, dto.workspaceId, user.id, dto.name);
    return { success: true, data: project, message: 'Project created from template' };
  }
}
