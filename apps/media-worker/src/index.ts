import * as path from 'path';
import * as dotenv from 'dotenv';
import { Worker } from 'bullmq';
import Redis from 'ioredis';
import { createDatabase } from '@ai-video-studio/database';
import { MediaQueuePayload, QUEUE_MEDIA, REDIS_EVENTS_CHANNEL, WorkerEvent } from '@ai-video-studio/shared-types';
import { loadConfig } from './config';
import { createProcessor } from './processor';

// Monorepo root .env (does not override variables already set in the environment).
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
dotenv.config();

async function main() {
  const config = loadConfig();
  const log = (m: string) => console.log(`${new Date().toISOString()} ${m}`);
  const { db, pool } = createDatabase(config.databaseUrl, 5);
  await pool.query('select 1'); // fail fast when the database is unreachable

  const publisher = new Redis({ ...config.redis, maxRetriesPerRequest: null });
  const publish = async (event: WorkerEvent) => {
    await publisher.publish(REDIS_EVENTS_CHANNEL, JSON.stringify(event));
  };

  const processor = createProcessor({ db, config, publish, log });
  const worker = new Worker<MediaQueuePayload>(QUEUE_MEDIA, processor, {
    connection: { ...config.redis, maxRetriesPerRequest: null },
    concurrency: config.concurrency,
  });
  worker.on('failed', (job, err) => log(`[media ${job?.data.mediaId}] job failed: ${err.message}`));
  worker.on('error', (err) => log(`worker error: ${err.message}`));
  log(`media-worker started (concurrency ${config.concurrency}, ffmpeg=${config.ffmpegPath}, storage=${config.storageRoot})`);

  let closing = false;
  const shutdown = async (signal: string) => {
    if (closing) return;
    closing = true;
    log(`${signal} received, shutting down...`);
    try {
      await worker.close(); // waits for in-flight jobs
      await publisher.quit();
      await pool.end();
    } finally {
      process.exit(0);
    }
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('media-worker failed to start:', err);
  process.exit(1);
});
