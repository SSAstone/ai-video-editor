import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { and, eq, gte, sql } from 'drizzle-orm';
import { creditTransactions, workspaces } from '../database/schema';
import { DatabaseService, DbExecutor } from '../database/database.service';

export type CreditTxType =
  | 'subscription_grant'
  | 'render_deduction'
  | 'render_refund'
  | 'ai_deduction'
  | 'ai_refund'
  | 'manual_add';

export class InsufficientCreditsException extends HttpException {
  constructor(required: number, available: number) {
    super(
      { message: `Insufficient credits: ${required} required, ${available} available` },
      HttpStatus.PAYMENT_REQUIRED
    );
  }
}

class AlreadyAppliedSignal extends Error {}

export interface CreditResult {
  applied: boolean;
  balance: number;
}

@Injectable()
export class CreditsService {
  constructor(private readonly databaseService: DatabaseService) {}

  async getBalance(workspaceId: string, executor?: DbExecutor): Promise<number> {
    const db = executor ?? this.databaseService.db;
    const [row] = await db
      .select({ balance: workspaces.creditBalance })
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId))
      .limit(1);
    return row?.balance ?? 0;
  }

  /**
   * Atomically deducts credits. The balance update is a single conditional UPDATE so concurrent
   * requests can never overdraw. When `referenceId` is supplied the (referenceId, type) pair is
   * unique, making the operation idempotent: a retry returns `applied: false`.
   */
  charge(
    workspaceId: string,
    amount: number,
    type: Extract<CreditTxType, 'render_deduction' | 'ai_deduction'>,
    description: string,
    referenceId?: string
  ): Promise<CreditResult> {
    return this.apply(workspaceId, -Math.ceil(amount), type, description, referenceId);
  }

  refund(
    workspaceId: string,
    amount: number,
    type: Extract<CreditTxType, 'render_refund' | 'ai_refund'>,
    description: string,
    referenceId: string
  ): Promise<CreditResult> {
    return this.apply(workspaceId, Math.ceil(amount), type, description, referenceId);
  }

  grant(
    workspaceId: string,
    amount: number,
    type: Extract<CreditTxType, 'subscription_grant' | 'manual_add'>,
    description: string,
    referenceId?: string,
    executor?: DbExecutor
  ): Promise<CreditResult> {
    return this.apply(workspaceId, Math.ceil(amount), type, description, referenceId, executor);
  }

  private async apply(
    workspaceId: string,
    delta: number,
    type: CreditTxType,
    description: string,
    referenceId?: string,
    executor?: DbExecutor
  ): Promise<CreditResult> {
    if (delta === 0) {
      return { applied: false, balance: await this.getBalance(workspaceId, executor) };
    }

    const run = async (tx: DbExecutor): Promise<CreditResult> => {
      if (referenceId) {
        const [existing] = await tx
          .select({ id: creditTransactions.id })
          .from(creditTransactions)
          .where(and(eq(creditTransactions.referenceId, referenceId), eq(creditTransactions.type, type)))
          .limit(1);
        if (existing) return { applied: false, balance: await this.getBalance(workspaceId, tx) };
      }

      const updated = await tx
        .update(workspaces)
        .set({ creditBalance: sql`${workspaces.creditBalance} + ${delta}`, updatedAt: new Date() })
        .where(
          delta < 0
            ? and(eq(workspaces.id, workspaceId), gte(workspaces.creditBalance, -delta))
            : eq(workspaces.id, workspaceId)
        )
        .returning({ balance: workspaces.creditBalance });

      if (updated.length === 0) {
        const available = await this.getBalance(workspaceId, tx);
        throw new InsufficientCreditsException(-delta, available);
      }

      const inserted = await tx
        .insert(creditTransactions)
        .values({
          workspaceId,
          amount: delta,
          balanceAfter: updated[0].balance,
          type,
          description,
          referenceId: referenceId ?? null,
        })
        .onConflictDoNothing()
        .returning({ id: creditTransactions.id });

      if (inserted.length === 0) {
        // Lost a race against a concurrent identical operation → undo the balance change
        throw new AlreadyAppliedSignal();
      }
      return { applied: true, balance: updated[0].balance };
    };

    try {
      if (executor) {
        // Caller owns the surrounding transaction. On the (rare) race the signal propagates so
        // the caller's transaction rolls back as a whole.
        return await run(executor);
      }
      return await this.databaseService.db.transaction((tx) => run(tx as unknown as DbExecutor));
    } catch (err) {
      if (err instanceof AlreadyAppliedSignal && !executor) {
        return { applied: false, balance: await this.getBalance(workspaceId) };
      }
      throw err;
    }
  }
}
