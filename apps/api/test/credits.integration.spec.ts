import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'crypto';
import { createDatabase, schema } from '@ai-video-studio/database';
import { CreditsService, InsufficientCreditsException } from '../src/billing/credits.service';
import { AccessService } from '../src/common/access/access.service';
import { DatabaseService } from '../src/database/database.service';
import { UserRole, WorkspaceRole } from '@ai-video-studio/shared-types';

// Runs against a real PostgreSQL (never the dev/cloud DB): TEST_DATABASE_URL must be set.
const url = process.env.TEST_DATABASE_URL;
const d = url ? describe : describe.skip;

d('credits + access (PostgreSQL)', () => {
  const { db, pool } = createDatabase(url ?? 'postgresql://invalid', 5);
  const dbService = { db } as unknown as DatabaseService;
  const credits = new CreditsService(dbService);
  const access = new AccessService(dbService);
  let ownerId = '';
  let strangerId = '';
  let workspaceId = '';

  beforeAll(async () => {
    const mk = async (tag: string) =>
      (await db.insert(schema.users).values({ email: `${tag}-${randomUUID()}@t.dev`, passwordHash: 'x', fullName: tag }).returning())[0].id;
    ownerId = await mk('owner');
    strangerId = await mk('stranger');
    const [ws] = await db
      .insert(schema.workspaces)
      .values({ name: 'T', slug: `t-${randomUUID()}`, ownerId, creditBalance: 10 })
      .returning();
    workspaceId = ws.id;
    await db.insert(schema.workspaceMembers).values({ workspaceId, userId: ownerId, role: WorkspaceRole.EDITOR });
  });

  afterAll(async () => {
    await pool.end();
  });

  it('never overdraws under concurrent charges', async () => {
    const results = await Promise.allSettled(
      Array.from({ length: 8 }, () => credits.charge(workspaceId, 3, 'render_deduction', 'race', randomUUID()))
    );
    const ok = results.filter((r) => r.status === 'fulfilled').length;
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(ok).toBe(3); // 10 credits / 3 each
    expect(rejected.every((r) => (r as PromiseRejectedResult).reason instanceof InsufficientCreditsException)).toBe(true);
    expect(await credits.getBalance(workspaceId)).toBe(1);
  });

  it('is idempotent per (reference, type): a retried charge or refund applies once', async () => {
    await credits.grant(workspaceId, 100, 'manual_add', 'top-up');
    const ref = randomUUID();
    const a = await credits.charge(workspaceId, 5, 'render_deduction', 'job', ref);
    const b = await credits.charge(workspaceId, 5, 'render_deduction', 'job', ref);
    expect([a.applied, b.applied]).toEqual([true, false]);
    const before = await credits.getBalance(workspaceId);
    const r1 = await credits.refund(workspaceId, 5, 'render_refund', 'job failed', ref);
    const r2 = await credits.refund(workspaceId, 5, 'render_refund', 'job failed', ref);
    expect([r1.applied, r2.applied]).toEqual([true, false]);
    expect(await credits.getBalance(workspaceId)).toBe(before + 5);
  });

  it('enforces workspace roles and treats foreign resources as not found', async () => {
    const owner = { id: ownerId, email: 'o', role: UserRole.USER, fullName: 'o' };
    const stranger = { id: strangerId, email: 's', role: UserRole.USER, fullName: 's' };
    await expect(access.assertWorkspaceAccess(owner, workspaceId, WorkspaceRole.EDITOR)).resolves.toBeDefined();
    await expect(access.assertWorkspaceAccess(owner, workspaceId, WorkspaceRole.ADMIN)).rejects.toThrow(/ADMIN/);
    await expect(access.assertWorkspaceAccess(stranger, workspaceId)).rejects.toThrow(/access/);
    const admin = { ...stranger, role: UserRole.SUPER_ADMIN };
    await expect(access.assertWorkspaceAccess(admin, workspaceId, WorkspaceRole.OWNER)).resolves.toBeDefined();
  });
});
