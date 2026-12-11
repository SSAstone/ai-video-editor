import * as bcrypt from 'bcryptjs';
import * as dotenv from 'dotenv';
import * as path from 'path';
import { randomBytes } from 'crypto';
import { eq } from 'drizzle-orm';
import { createDatabase, schema } from '@ai-video-studio/database';
import { UserRole, WorkspaceRole } from '@ai-video-studio/shared-types';
import { DEFAULT_PLANS } from '../billing/plans.seed';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@aivideostudio.local';

async function seed() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL is not set');
  const { db, pool } = createDatabase(connectionString, 2);

  try {
    // Plans (idempotent)
    for (const plan of DEFAULT_PLANS) {
      await db.insert(schema.plans).values({ ...plan, isActive: true }).onConflictDoNothing({ target: schema.plans.code });
    }

    const [existing] = await db.select().from(schema.users).where(eq(schema.users.email, ADMIN_EMAIL)).limit(1);
    if (existing) {
      console.log(`Admin ${ADMIN_EMAIL} already exists – nothing to do.`);
      return;
    }

    const password = process.env.SEED_ADMIN_PASSWORD ?? randomBytes(9).toString('base64url');
    const passwordHash = await bcrypt.hash(password, 12);
    const [freePlan] = await db.select().from(schema.plans).where(eq(schema.plans.code, 'free')).limit(1);

    await db.transaction(async (tx) => {
      const [admin] = await tx
        .insert(schema.users)
        .values({ email: ADMIN_EMAIL, passwordHash, fullName: 'Studio Admin', role: UserRole.SUPER_ADMIN, isEmailVerified: true })
        .returning();
      const [ws] = await tx
        .insert(schema.workspaces)
        .values({ name: 'Studio Workspace', slug: `studio-${randomBytes(3).toString('hex')}`, ownerId: admin.id, creditBalance: 1000 })
        .returning();
      await tx.insert(schema.workspaceMembers).values({ workspaceId: ws.id, userId: admin.id, role: WorkspaceRole.OWNER });
      await tx.insert(schema.subscriptions).values({
        workspaceId: ws.id,
        planId: freePlan.id,
        currentPeriodEnd: new Date(Date.now() + 30 * 86_400_000),
      });
      await tx.insert(schema.creditTransactions).values({
        workspaceId: ws.id,
        amount: 1000,
        balanceAfter: 1000,
        type: 'subscription_grant',
        description: 'Seed credits',
      });
    });

    console.log(`Created SUPER_ADMIN ${ADMIN_EMAIL}`);
    if (!process.env.SEED_ADMIN_PASSWORD) console.log(`Generated password (shown once): ${password}`);
  } finally {
    await pool.end();
  }
}

seed().catch((err) => {
  console.error('Seed failed:', err.message);
  process.exit(1);
});
