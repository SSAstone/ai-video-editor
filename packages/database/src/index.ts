import { Pool } from 'pg';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from './schema';

export * from './schema';
export { schema };

export type Database = NodePgDatabase<typeof schema>;

/** Creates a pooled drizzle client. Used by the API and by standalone workers. */
export function createDatabase(connectionString: string, max = 10): { db: Database; pool: Pool } {
  const pool = new Pool({ connectionString, max, connectionTimeoutMillis: 5000 });
  return { db: drizzle(pool, { schema }), pool };
}
