import type { RenderProgressPayload, RenderCompletedPayload } from './socket';

export const QUEUE_RENDER = 'render';
export const QUEUE_MEDIA = 'media';
/** Redis pub/sub channel workers use to push realtime events to the API's websocket gateway. */
export const REDIS_EVENTS_CHANNEL = 'avs:events';
/** Redis key (per render job) set by the API to request cooperative cancellation. */
export const renderCancelKey = (jobId: string) => `avs:render:cancel:${jobId}`;

export interface RenderQueuePayload {
  /** render_jobs.id – everything else is loaded from PostgreSQL by the worker. */
  jobId: string;
}

export interface MediaQueuePayload {
  /** media_assets.id */
  mediaId: string;
}

export type WorkerEvent =
  | { type: 'render.progress'; payload: RenderProgressPayload }
  | { type: 'render.completed'; payload: RenderCompletedPayload }
  | { type: 'render.failed'; payload: { jobId: string; projectId: string; message: string; cancelled: boolean } }
  | { type: 'media.ready'; payload: { mediaId: string; workspaceId: string } }
  | { type: 'media.failed'; payload: { mediaId: string; workspaceId: string; message: string } };
