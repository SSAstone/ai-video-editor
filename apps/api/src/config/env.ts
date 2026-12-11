import { z } from 'zod';

const boolish = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1');

/**
 * Single source of truth for API configuration. Validated at boot: the process
 * refuses to start with a missing / malformed configuration instead of silently
 * falling back to insecure defaults.
 */
export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().positive().default(4000),
  WEB_PORT: z.coerce.number().int().positive().default(3000),
  CORS_ORIGINS: z.string().default('http://localhost:3000'),

  DATABASE_URL: z.string().url(),
  REDIS_HOST: z.string().default('localhost'),
  REDIS_PORT: z.coerce.number().int().positive().default(6379),
  REDIS_PASSWORD: z.string().optional().default(''),

  STORAGE_DRIVER: z.enum(['local']).default('local'),
  LOCAL_STORAGE_PATH: z.string().default('./storage'),
  MAX_UPLOAD_SIZE_MB: z.coerce.number().positive().default(500),
  MAX_VIDEO_DURATION_SECONDS: z.coerce.number().positive().default(1800),

  FFMPEG_PATH: z.string().default('ffmpeg'),
  FFPROBE_PATH: z.string().default('ffprobe'),

  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  JWT_ACCESS_EXPIRATION: z.string().default('15m'),
  JWT_REFRESH_EXPIRATION_DAYS: z.coerce.number().int().positive().default(7),
  REQUIRE_EMAIL_VERIFICATION: boolish.default('false'),
  SIGNUP_CREDITS: z.coerce.number().int().nonnegative().default(100),

  AI_PROVIDER: z.enum(['none', 'local', 'openai', 'gemini']).default('local'),
  OPENAI_API_KEY: z.string().optional().default(''),
  OPENAI_MODEL: z.string().default('gpt-4o-mini'),
  OPENAI_TRANSCRIBE_MODEL: z.string().default('whisper-1'),
  GEMINI_API_KEY: z.string().optional().default(''),
  GEMINI_MODEL: z.string().default('gemini-1.5-flash'),

  RENDER_CREDITS_PER_MINUTE: z.coerce.number().nonnegative().default(5),
  AI_PLAN_CREDITS: z.coerce.number().int().nonnegative().default(2),
  AI_SUBTITLE_CREDITS_PER_MINUTE: z.coerce.number().nonnegative().default(3),
});

export type AppEnv = z.infer<typeof envSchema>;

export function validateEnv(raw: Record<string, unknown>): AppEnv {
  const parsed = envSchema.safeParse(raw);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((i) => `  - ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${details}`);
  }
  return parsed.data;
}
