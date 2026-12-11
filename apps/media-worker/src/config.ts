import * as path from 'path';
import * as fs from 'fs';
import { z } from 'zod';

/** apps/api, relative to apps/media-worker/{src,dist}. */
const API_DIR = path.resolve(__dirname, '../../api');

const schema = z.object({
  DATABASE_URL: z.string().url(),
  REDIS_HOST: z.string().default('localhost'),
  REDIS_PORT: z.coerce.number().int().positive().default(6379),
  REDIS_PASSWORD: z.string().optional().default(''),
  LOCAL_STORAGE_PATH: z.string().default('./storage'),
  MAX_VIDEO_DURATION_SECONDS: z.coerce.number().positive().default(1800),
  MEDIA_WORKER_CONCURRENCY: z.coerce.number().int().positive().default(2),
  FFMPEG_PATH: z.string().default('ffmpeg'),
  FFPROBE_PATH: z.string().default('ffprobe'),
});

export interface WorkerConfig {
  databaseUrl: string;
  redis: { host: string; port: number; password?: string };
  storageRoot: string;
  maxDurationSeconds: number;
  concurrency: number;
  ffmpegPath: string;
  ffprobePath: string;
}

/**
 * Resolves a binary: an explicit env path wins; otherwise the npm-bundled installer binary is used.
 * The literal default ("ffmpeg"/"ffprobe") means "not configured", so the bundled binary is preferred.
 */
export function resolveBinary(configured: string, defaultName: string, installerPackage: string): string {
  if (configured && configured !== defaultName) return configured;
  try {
    // dynamic by design: the installer package name is a parameter
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const bundled = (require(installerPackage) as { path: string }).path;
    if (bundled && fs.existsSync(bundled)) return bundled;
  } catch {
    // installer package not available: fall through to PATH lookup
  }
  return defaultName;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): WorkerConfig {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid media-worker environment:\n${details}`);
  }
  const e = parsed.data;
  return {
    databaseUrl: e.DATABASE_URL,
    redis: { host: e.REDIS_HOST, port: e.REDIS_PORT, password: e.REDIS_PASSWORD || undefined },
    // A relative path is resolved against apps/api, the directory the API runs from, so both
    // processes share one storage root. Prefer an absolute LOCAL_STORAGE_PATH in deployments.
    storageRoot: path.resolve(API_DIR, e.LOCAL_STORAGE_PATH),
    maxDurationSeconds: e.MAX_VIDEO_DURATION_SECONDS,
    concurrency: e.MEDIA_WORKER_CONCURRENCY,
    ffmpegPath: resolveBinary(e.FFMPEG_PATH, 'ffmpeg', '@ffmpeg-installer/ffmpeg'),
    ffprobePath: resolveBinary(e.FFPROBE_PATH, 'ffprobe', '@ffprobe-installer/ffprobe'),
  };
}
