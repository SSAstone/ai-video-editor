import { ForbiddenException, Injectable, Logger, NotFoundException, NotImplementedException, OnModuleInit } from '@nestjs/common';
import { and, desc, eq } from 'drizzle-orm';
import { v5 as uuidv5 } from 'uuid';
import { DatabaseService, DbExecutor } from '../database/database.service';
import { creditTransactions, plans, subscriptions, usageRecords } from '../database/schema';
import { CreditsService } from './credits.service';
import { DEFAULT_PLANS } from './plans.seed';
import { ConfigService } from '@nestjs/config';

const PERIOD_NAMESPACE = '7f1c2b52-8a0e-4c0e-a3a9-5d1d3a9a7a10';
const PERIOD_MS = 30 * 24 * 60 * 60 * 1000;

@Injectable()
export class BillingService implements OnModuleInit {
  private readonly logger = new Logger(BillingService.name);

  constructor(
    private readonly databaseService: DatabaseService,
    private readonly creditsService: CreditsService,
    private readonly configService: ConfigService
  ) {}

  /** Makes sure the built-in plans exist, so a fresh database works without running the seed. */
  async onModuleInit() {
    for (const plan of DEFAULT_PLANS) {
      await this.databaseService.db
        .insert(plans)
        .values({ ...plan, isActive: true })
        .onConflictDoNothing({ target: plans.code });
    }
  }

  getPlans() {
    return this.databaseService.db.select().from(plans).where(eq(plans.isActive, true)).orderBy(plans.priceMonthlyCents);
  }

  async getPlanByCode(code: string) {
    const [plan] = await this.databaseService.db.select().from(plans).where(eq(plans.code, code)).limit(1);
    if (!plan) throw new NotFoundException(`Plan "${code}" not found`);
    return plan;
  }

  /** Creates the free subscription and signup credits for a brand-new workspace (inside the caller's tx). */
  async initWorkspaceBilling(tx: DbExecutor, workspaceId: string) {
    const [free] = await tx.select().from(plans).where(eq(plans.code, 'free')).limit(1);
    if (!free) throw new Error('Free plan is missing');
    const now = new Date();
    await tx.insert(subscriptions).values({
      workspaceId,
      planId: free.id,
      status: 'active',
      currentPeriodStart: now,
      currentPeriodEnd: new Date(now.getTime() + PERIOD_MS),
    });
    const signup = this.configService.get<number>('SIGNUP_CREDITS') ?? free.monthlyCredits;
    if (signup > 0) {
      await this.creditsService.grant(workspaceId, signup, 'subscription_grant', 'Welcome credits', undefined, tx);
    }
  }

  /**
   * Current subscription + plan. Lazily rolls the billing period forward and grants the monthly
   * credits exactly once per period (deterministic reference id => idempotent).
   */
  async getSubscription(workspaceId: string) {
    const db = this.databaseService.db;
    const load = async () => {
      const [row] = await db
        .select({ subscription: subscriptions, plan: plans })
        .from(subscriptions)
        .innerJoin(plans, eq(subscriptions.planId, plans.id))
        .where(eq(subscriptions.workspaceId, workspaceId))
        .limit(1);
      return row;
    };

    let row = await load();
    if (!row) throw new NotFoundException('Workspace has no subscription');

    const now = new Date();
    if (row.subscription.status === 'active' && row.subscription.currentPeriodEnd <= now) {
      const periods = Math.floor((now.getTime() - row.subscription.currentPeriodStart.getTime()) / PERIOD_MS);
      const newStart = new Date(row.subscription.currentPeriodStart.getTime() + periods * PERIOD_MS);
      const reference = uuidv5(`${row.subscription.id}:${newStart.toISOString()}`, PERIOD_NAMESPACE);
      await db.transaction(async (tx) => {
        const exec = tx as unknown as DbExecutor;
        await tx
          .update(subscriptions)
          .set({
            currentPeriodStart: newStart,
            currentPeriodEnd: new Date(newStart.getTime() + PERIOD_MS),
            updatedAt: now,
          })
          .where(eq(subscriptions.id, row!.subscription.id));
        await this.creditsService.grant(
          workspaceId,
          row!.plan.monthlyCredits,
          'subscription_grant',
          `Monthly credits for ${row!.plan.name}`,
          reference,
          exec
        );
      });
      row = (await load())!;
    }
    return row;
  }

  async getCreditBalance(workspaceId: string) {
    return this.creditsService.getBalance(workspaceId);
  }

  listTransactions(workspaceId: string, limit = 50) {
    return this.databaseService.db
      .select()
      .from(creditTransactions)
      .where(eq(creditTransactions.workspaceId, workspaceId))
      .orderBy(desc(creditTransactions.createdAt))
      .limit(Math.min(limit, 200));
  }

  /**
   * Plan change. No payment gateway is integrated yet, so only free plans can be self-served;
   * paid plans can be assigned by a SUPER_ADMIN (e.g. after an offline payment).
   */
  async changePlan(workspaceId: string, planCode: string, isSuperAdmin: boolean) {
    const plan = await this.getPlanByCode(planCode);
    if (plan.priceMonthlyCents > 0 && !isSuperAdmin) {
      throw new NotImplementedException('Paid plans require a payment provider, which is not configured yet');
    }
    if (!plan.isActive) throw new ForbiddenException('Plan is not available');
    const now = new Date();
    await this.databaseService.db
      .update(subscriptions)
      .set({
        planId: plan.id,
        status: 'active',
        currentPeriodStart: now,
        currentPeriodEnd: new Date(now.getTime() + PERIOD_MS),
        updatedAt: now,
      })
      .where(eq(subscriptions.workspaceId, workspaceId));
    return this.getSubscription(workspaceId);
  }

  async recordUsage(workspaceId: string, metric: string, quantity: number, unit: string) {
    await this.databaseService.db
      .insert(usageRecords)
      .values({ workspaceId, metric, quantity: Math.round(quantity), unit });
  }

  async getUsage(workspaceId: string) {
    const rows = await this.databaseService.db
      .select()
      .from(usageRecords)
      .where(eq(usageRecords.workspaceId, workspaceId));
    const totals: Record<string, number> = {};
    for (const r of rows) totals[r.metric] = (totals[r.metric] ?? 0) + r.quantity;
    return totals;
  }

  /** Throws unless the requested vertical resolution is allowed by the workspace's plan. */
  async assertResolutionAllowed(workspaceId: string, height: number) {
    const { plan } = await this.getSubscription(workspaceId);
    const maxHeight = plan.maxResolution === '4k' ? 2160 : plan.maxResolution === '720p' ? 720 : 1080;
    // allow portrait formats: compare the longer edge against the plan's 16:9 long edge
    if (height > maxHeight * (16 / 9) + 1) {
      throw new ForbiddenException(`Your ${plan.name} plan supports exports up to ${plan.maxResolution}`);
    }
  }
}
