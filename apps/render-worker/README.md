# Render worker

BullMQ worker (queue `render`) that turns a saved project timeline into an H.264/AAC MP4 with FFmpeg.
Rendering never runs inside the API: the API validates, charges credits, stores a `render_jobs` row
(including a snapshot of the saved timeline) and enqueues `{ jobId }`; this process does the work.

```
pnpm --filter @ai-video-studio/render-worker dev     # ts-node, needs Postgres + Redis
pnpm --filter @ai-video-studio/render-worker test    # vitest, pure filter-graph tests
pnpm --filter @ai-video-studio/render-worker build && pnpm --filter @ai-video-studio/render-worker start
```

## Configuration (env, the monorepo `.env` is loaded; real env vars win)

| Variable | Default | Notes |
| --- | --- | --- |
| `DATABASE_URL` | required | same database as the API |
| `REDIS_HOST` / `REDIS_PORT` / `REDIS_PASSWORD` | localhost / 6379 | |
| `LOCAL_STORAGE_PATH` | `./storage` | relative paths are resolved against `apps/api` (the API's cwd) so both processes share one root |
| `FFMPEG_PATH` / `FFPROBE_PATH` | `ffmpeg` / `ffprobe` | when left at the default the bundled `@ffmpeg-installer` / `@ffprobe-installer` binaries are used (`src/ffmpeg-binaries.ts`) |
| `FONT_PATH` | auto-discovered system font | a `.ttf`/`.otf` for text clips; render fails with a clear error if text exists and no font is found |
| `RENDER_CONCURRENCY` | 1 | parallel renders per process |
| `RENDER_CANCEL_POLL_MS` | 1000 | how often the cancel flag is polled |
| `RENDER_PROGRESS_INTERVAL_MS` | 1000 | DB / socket progress throttle |

## Pipeline

1. Load `render_jobs` row; skip if it is already terminal or the cancel flag (`avs:render:cancel:<id>`) is set.
2. `QUEUED -> PROCESSING` (conditional update, so a concurrent cancel wins cleanly).
3. Validate every referenced `media_assets` row (same workspace, `READY`, file inside the storage root, readable by ffprobe).
4. `buildRenderCommand()` (`src/filter-graph.ts`, pure) produces the ffmpeg args; text is written to per-job files.
5. ffmpeg runs in `storage/temp/renders/<jobId>` with `-progress pipe:1`; progress goes to the DB and Redis (`render.progress`).
6. Output is moved to `storage/renders/<jobId>.mp4` (re-runs overwrite), job -> `COMPLETED`, `usage_records` row, `render.completed` event.
7. The temp dir is always removed (`finally`), stale ones (>24h) are removed on boot.

Failure handling: input problems (missing file, invalid timeline) fail immediately; other errors are retried
by BullMQ (2 attempts, exponential backoff, status goes back to `QUEUED` with the reason). Final failure sets
`FAILED` + `errorMessage` and refunds the credits (`render_refund`, idempotent per job via the unique
`(reference_id, type)` index). Cancel while queued: API removes the job and refunds. Cancel while running:
the worker kills ffmpeg, status `CANCELLED`, no refund (the work was performed).

## Supported / unsupported

Supported: multiple video + image tracks (z-order = `transform.zIndex`, then track index, then start), per-clip
start/duration/sourceStart, speed (video `setpts`, audio `atempo` chain), position/scale/rotation/opacity, fade /
crossfade / dissolve transitions (alpha fades), brightness/contrast/saturation/blur/grayscale/sepia/invert/hue/vignette
effects, audio volume/mute/fades/pan, audio tracks mixed with `adelay`, track mute/visibility, background colour,
freeze-frame when the source is shorter than its slot, clips without audio, images as video, text via `drawtext`
(colour, size, box, stroke, hard shadow, per-line alignment, opacity, fades), quality presets, optional bitrate.

Not supported (a warning is written to the job log and `options.warnings`; nothing is silently dropped):
wipe/slide/zoom transitions, text rotation, letter spacing, rounded text boxes, shadow blur, italic / per-clip
font family or weight (one `FONT_PATH` font is used), complex-script shaping (Bengali/Arabic conjuncts need
libraqm; glyph coverage depends on the font), output formats other than MP4 (rejected by the API).

## Remotion decision

Remotion (React-based dynamic visuals) is intentionally **not** used. It needs a headless Chromium, a bundler
step and a licence review, which is a very heavy dependency and could not be verified end-to-end in a
local-first setup within reasonable effort. The FFmpeg graph above is the verified deliverable. If React-driven
templates are required later, add a second processor that renders a Remotion composition to frames/video and
feeds the result into this graph as an ordinary video clip.
