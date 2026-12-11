import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Query, UseGuards } from '@nestjs/common';
import { IsEnum } from 'class-validator';
import { ApiResponse, UserRole } from '@ai-video-studio/shared-types';
import { AdminService } from './admin.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { CurrentUser, Roles } from '../auth/decorators/auth.decorators';
import { AuthUser } from '../auth/auth.types';

class SetRoleDto {
  @IsEnum(UserRole)
  role!: UserRole;
}

@Controller('admin')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.SUPER_ADMIN)
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  @Get('stats')
  async getStats(): Promise<ApiResponse> {
    return { success: true, data: await this.adminService.getSystemStats() };
  }

  @Get('users')
  async listUsers(@Query('limit') limit?: string, @Query('offset') offset?: string): Promise<ApiResponse> {
    return { success: true, data: await this.adminService.listUsers(Number(limit) || 50, Number(offset) || 0) };
  }

  @Patch('users/:id/role')
  async setRole(
    @CurrentUser() actor: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SetRoleDto
  ): Promise<ApiResponse> {
    return { success: true, data: await this.adminService.setUserRole(actor.id, id, dto.role) };
  }

  @Get('render-jobs')
  async renderJobs(@Query('limit') limit?: string): Promise<ApiResponse> {
    return { success: true, data: await this.adminService.listRenderJobs(Number(limit) || 50) };
  }

  @Get('audit-logs')
  async auditLogs(@Query('limit') limit?: string): Promise<ApiResponse> {
    return { success: true, data: await this.adminService.listAuditLogs(Number(limit) || 100) };
  }
}
