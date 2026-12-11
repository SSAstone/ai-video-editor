import * as fs from 'fs';
import * as path from 'path';
import { z } from 'zod';
import { resolveFfmpegPath, resolveFfprobePath } from './ffmpeg-binaries';

const envSchema = z.object({
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  REDIS_HOST: z.string().default('localhost'),
  REDIS_PORT: z.coerce.number().int().positive().default(6379),
  REDIS_PASSWORD: z.string().optional().default(''),
  LOCAL_STORAGE_PATH: z.string().default('./storage'),
  FFMPEG_PATH: z.string().default('ffmpeg'),
  FFPROBE_PATH: z.string().default('ffprobe'),
  FONT_PATH: z.string().optional().default(''),
  RENDER_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(1),
  RENDER_CANCEL_POLL_MS: z.coerce.number().int().min(100).default(1000),
  RENDER_PROGRESS_INTERVAL_MS: z.coerce.number().int().min(100).default(1000),
});

export interface WorkerConfig {
  databaseUrl: string;
  redis: { host: string; port: number; password?: string };
  storageRoot: string;
  ffmpegPath: string;
  ffprobePath: string;
  fontPath?: string;
  concurrency: number;
  cancelPollMs: number;
  progressIntervalMs: number;
}

const SYSTEM_FONTS = [
  '/System/Library/Fonts/Supplemental/Arial Bold.ttf',
  '/System/Library/Fonts/Supplemental/Arial.ttf',
  '/Library/Fonts/Arial.ttf',
  '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
  '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
  '/usr/share/fonts/dejavu/DejaVuSans.ttf',
  '/usr/share/fonts/TTF/DejaVuSans.ttf',
  '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf',
  'C:\\Windows\\Fonts\\arial.ttf',
];

/**
 * Relative LOCAL_STORAGE_PATH values are resolved against apps/api, because that is the cwd the
 * API runs with; both processes must agree on the storage root.
 */
export function loadConfig(raw: NodeJS.ProcessEnv = process.env): WorkerConfig {
  const parsed = envSchema.safeParse(raw);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid render-worker configuration:\n${details}`);
  }
  const env = parsed.data;
  const apiDir = path.resolve(__dirname, '..', '..', 'api');
  const storageRoot = path.isAbsolute(env.LOCAL_STORAGE_PATH)
    ? env.LOCAL_STORAGE_PATH
    : path.resolve(apiDir, env.LOCAL_STORAGE_PATH);

  let fontPath: string | undefined;
  if (env.FONT_PATH) {
    if (!fs.existsSync(env.FONT_PATH)) throw new Error(`FONT_PATH does not exist: ${env.FONT_PATH}`);
    fontPath = env.FONT_PATH;
  } else {
    fontPath = SYSTEM_FONTS.find((f) => fs.existsSync(f));
  }

  return {
    databaseUrl: env.DATABASE_URL,
    redis: { host: env.REDIS_HOST, port: env.REDIS_PORT, password: env.REDIS_PASSWORD || undefined },
    storageRoot,
    ffmpegPath: resolveFfmpegPath(env.FFMPEG_PATH),
    ffprobePath: resolveFfprobePath(env.FFPROBE_PATH),
    fontPath,
    concurrency: env.RENDER_CONCURRENCY,
    cancelPollMs: env.RENDER_CANCEL_POLL_MS,
    progressIntervalMs: env.RENDER_PROGRESS_INTERVAL_MS,
  };
}
