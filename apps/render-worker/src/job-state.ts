import { and, eq, inArray, sql } from 'drizzle-orm';
import { creditTransactions, renderJobs, usageRecords, workspaces } from '@ai-video-studio/database';
import type { Database } from '@ai-video-studio/database';

export type RenderJobRow = typeof renderJobs.$inferSelect;

const ACTIVE = ['QUEUED', 'PROCESSING'];

/**
 * Credit refund with the same idempotency rule as the API's CreditsService: one
 * (referenceId, 'render_refund') row per render job, enforced by a unique index.
 * Must run inside a transaction together with the status change that justifies it.
 */
async function refundCredits(tx: Pick<Database, 'select' | 'update' | 'insert'>, job: Pick<RenderJobRow, 'id' | 'workspaceId' | 'creditsCharged'>) {
  if (job.creditsCharged <= 0) return false;
  const [existing] = await tx
    .select({ id: creditTransactions.id })
    .from(creditTransactions)
    .where(and(eq(creditTransactions.referenceId, job.id), eq(creditTransactions.type, 'render_refund')))
    .limit(1);
  if (existing) return false;
  const [updated] = await tx
    .update(workspaces)
    .set({ creditBalance: sql`${workspaces.creditBalance} + ${job.creditsCharged}`, updatedAt: new Date() })
    .where(eq(workspaces.id, job.workspaceId))
    .returning({ balance: workspaces.creditBalance });
  if (!updated) return false;
  const inserted = await tx
    .insert(creditTransactions)
    .values({
      workspaceId: job.workspaceId,
      amount: job.creditsCharged,
      balanceAfter: updated.balance,
      type: 'render_refund',
      description: 'Refund for failed render',
      referenceId: job.id,
    })
    .onConflictDoNothing()
    .returning({ id: creditTransactions.id });
  if (inserted.length === 0) throw new Error('refund raced with a concurrent refund'); // rolls back
  return true;
}

/** QUEUED -> PROCESSING. Returns false if the job is no longer runnable (cancelled/finished). */
export async function markProcessing(db: Database, jobId: string, attempt: number): Promise<boolean> {
  const rows = await db
    .update(renderJobs)
    .set({
      status: 'PROCESSING',
      attempts: attempt,
      progress: 0,
      errorMessage: null,
      startedAt: sql`coalesce(${renderJobs.startedAt}, now())`,
      updatedAt: new Date(),
    })
    .where(and(eq(renderJobs.id, jobId), inArray(renderJobs.status, ACTIVE)))
    .returning({ id: renderJobs.id });
  return rows.length > 0;
}

/** Attempt failed but BullMQ will retry: put the job back to QUEUED with a visible reason. */
export async function markRetrying(db: Database, jobId: string, message: string) {
  await db
    .update(renderJobs)
    .set({ status: 'QUEUED', progress: 0, errorMessage: `Attempt failed, retrying: ${message}`.slice(0, 2000), updatedAt: new Date() })
    .where(and(eq(renderJobs.id, jobId), eq(renderJobs.status, 'PROCESSING')));
}

/** Terminal failure + refund, atomically. Returns the job if this call performed the transition. */
export async function markFailed(db: Database, jobId: string, message: string): Promise<RenderJobRow | null> {
  return db.transaction(async (tx) => {
    const [job] = await tx
      .update(renderJobs)
      .set({ status: 'FAILED', errorMessage: message.slice(0, 2000), completedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(renderJobs.id, jobId), inArray(renderJobs.status, ACTIVE)))
      .returning();
    if (!job) return null;
    await refundCredits(tx, job);
    return job;
  });
}

/** Cancellation observed by the worker mid-render (work was performed: no refund). */
export async function markCancelled(db: Database, jobId: string): Promise<RenderJobRow | null> {
  const [job] = await db
    .update(renderJobs)
    .set({ status: 'CANCELLED', errorMessage: 'Cancelled by user', completedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(renderJobs.id, jobId), inArray(renderJobs.status, ACTIVE)))
    .returning();
  return job ?? null;
}

export async function markCompleted(
  db: Database,
  job: RenderJobRow,
  output: { storageKey: string; url: string; sizeBytes: number; durationSec: number; totalFrames: number; warnings: string[] }
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [done] = await tx
      .update(renderJobs)
      .set({
        status: 'COMPLETED',
        progress: 100,
        currentFrame: output.totalFrames,
        totalFrames: output.totalFrames,
        outputStorageKey: output.storageKey,
        outputUrl: output.url,
        outputSizeBytes: output.sizeBytes,
        errorMessage: null,
        options: sql`${renderJobs.options} || ${JSON.stringify({ warnings: output.warnings })}::jsonb`,
        completedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(and(eq(renderJobs.id, job.id), eq(renderJobs.status, 'PROCESSING')))
      .returning({ id: renderJobs.id });
    if (!done) return false;
    await tx.insert(usageRecords).values({
      workspaceId: job.workspaceId,
      metric: 'render_minutes',
      quantity: Math.max(1, Math.ceil(output.durationSec / 60)),
      unit: 'minutes',
    });
    return true;
  });
}

export async function updateProgress(db: Database, jobId: string, progress: number, frame: number, total: number) {
  await db
    .update(renderJobs)
    .set({ progress, currentFrame: frame, totalFrames: total, updatedAt: new Date() })
    .where(and(eq(renderJobs.id, jobId), eq(renderJobs.status, 'PROCESSING')));
}
