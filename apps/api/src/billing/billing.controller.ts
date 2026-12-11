import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiResponse, UserRole, WorkspaceRole } from '@ai-video-studio/shared-types';
import { BillingService } from './billing.service';
import { CreditsService } from './credits.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { CurrentUser, Roles } from '../auth/decorators/auth.decorators';
import { AuthUser } from '../auth/auth.types';
import { AccessService } from '../common/access/access.service';
import { ChangePlanDto, GrantCreditsDto } from './dto/billing.dto';

@Controller('billing')
@UseGuards(JwtAuthGuard, RolesGuard)
export class BillingController {
  constructor(
    private readonly billingService: BillingService,
    private readonly creditsService: CreditsService,
    private readonly access: AccessService
  ) {}

  @Get('plans')
  async getPlans(): Promise<ApiResponse> {
    return { success: true, data: await this.billingService.getPlans() };
  }

  @Get('workspaces/:workspaceId/credits')
  async getCredits(
    @CurrentUser() user: AuthUser,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string
  ): Promise<ApiResponse> {
    await this.access.assertWorkspaceAccess(user, workspaceId, WorkspaceRole.VIEWER);
    return { success: true, data: { balance: await this.billingService.getCreditBalance(workspaceId) } };
  }

  @Get('workspaces/:workspaceId/subscription')
  async getSubscription(
    @CurrentUser() user: AuthUser,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string
  ): Promise<ApiResponse> {
    await this.access.assertWorkspaceAccess(user, workspaceId, WorkspaceRole.VIEWER);
    const { subscription, plan } = await this.billingService.getSubscription(workspaceId);
    return { success: true, data: { subscription, plan } };
  }

  @Post('workspaces/:workspaceId/subscription')
  async changePlan(
    @CurrentUser() user: AuthUser,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Body() dto: ChangePlanDto
  ): Promise<ApiResponse> {
    await this.access.assertWorkspaceAccess(user, workspaceId, WorkspaceRole.OWNER);
    const data = await this.billingService.changePlan(workspaceId, dto.planCode, user.role === UserRole.SUPER_ADMIN);
    return { success: true, data, message: 'Plan updated' };
  }

  @Get('workspaces/:workspaceId/transactions')
  async getTransactions(
    @CurrentUser() user: AuthUser,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Query('limit') limit?: string
  ): Promise<ApiResponse> {
    await this.access.assertWorkspaceAccess(user, workspaceId, WorkspaceRole.ADMIN);
    return { success: true, data: await this.billingService.listTransactions(workspaceId, Number(limit) || 50) };
  }

  @Get('workspaces/:workspaceId/usage')
  async getUsage(
    @CurrentUser() user: AuthUser,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string
  ): Promise<ApiResponse> {
    await this.access.assertWorkspaceAccess(user, workspaceId, WorkspaceRole.VIEWER);
    return { success: true, data: await this.billingService.getUsage(workspaceId) };
  }

  /** Manual credit grant. Restricted to platform administrators (no self-service free credits). */
  @Post('workspaces/:workspaceId/topup')
  @Roles(UserRole.SUPER_ADMIN)
  async grantCredits(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Body() dto: GrantCreditsDto
  ): Promise<ApiResponse> {
    const result = await this.creditsService.grant(workspaceId, dto.amount, 'manual_add', dto.reason ?? 'Manual grant');
    return { success: true, data: { balance: result.balance }, message: `${dto.amount} credits added` };
  }
}
