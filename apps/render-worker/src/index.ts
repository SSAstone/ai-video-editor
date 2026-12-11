import * as fs from 'fs';
import * as path from 'path';
import * as dotenv from 'dotenv';
import { Worker, UnrecoverableError } from 'bullmq';
import Redis from 'ioredis';
import { createDatabase } from '@ai-video-studio/database';
import { QUEUE_RENDER, RenderQueuePayload } from '@ai-video-studio/shared-types';

// Load the monorepo .env (existing process env vars, e.g. DATABASE_URL overrides, always win).
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

import { loadConfig } from './config';
import { ProcessorContext, finalizeExternalFailure, processRenderJob } from './render-processor';

const STALE_TEMP_MS = 24 * 60 * 60 * 1000;

async function cleanStaleTempDirs(storageRoot: string, log: (m: string) => void) {
  const dir = path.join(storageRoot, 'temp', 'renders');
  const entries = await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const full = path.join(dir, entry.name);
    const stat = await fs.promises.stat(full).catch(() => null);
    if (stat && Date.now() - stat.mtimeMs > STALE_TEMP_MS) {
      await fs.promises.rm(full, { recursive: true, force: true });
      log(`removed stale temp dir ${entry.name}`);
    }
  }
}

async function main() {
  const config = loadConfig();
  const log = (message: string) => console.log(`[render-worker] ${message}`);
  const { db, pool } = createDatabase(config.databaseUrl, config.concurrency + 3);
  await pool.query('select 1'); // fail fast if the database is unreachable

  const redis = new Redis({ ...config.redis, maxRetriesPerRequest: null });
  const ctx: ProcessorContext = { db, redis, config, log };

  log(`storage root: ${config.storageRoot}`);
  log(`ffmpeg: ${config.ffmpegPath}`);
  log(`font: ${config.fontPath ?? 'none found (text clips will fail; set FONT_PATH)'}`);
  await cleanStaleTempDirs(config.storageRoot, log);

  const worker = new Worker<RenderQueuePayload>(QUEUE_RENDER, (job) => processRenderJob(ctx, job), {
    connection: { ...config.redis },
    concurrency: config.concurrency,
  });

  worker.on('failed', (job, err) => {
    if (!job) return;
    const exhausted = err instanceof UnrecoverableError || job.attemptsMade >= (job.opts.attempts ?? 1);
    if (exhausted) {
      finalizeExternalFailure(ctx, job.data.jobId, err.message).catch((e) => log(`finalize failed: ${e.message}`));
    }
  });
  worker.on('error', (err) => log(`worker error: ${err.message}`));
  worker.on('ready', () => log(`listening on queue "${QUEUE_RENDER}" (concurrency ${config.concurrency})`));

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    log(`${signal} received, waiting for active renders to finish...`);
    await worker.close();
    await redis.quit();
    await pool.end();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('[render-worker] fatal:', err);
  process.exit(1);
});
