import { ApiResponse, ExportFormat, ExportResolution, RenderJobDto, RenderOptions } from '@ai-video-studio/shared-types';
import { api, getErrorStatus } from './api';
import { estimateRenderCredits } from '../stores/billing.store';

export type RenderQuality = NonNullable<RenderOptions['quality']>;

const SHORT_SIDE: Record<Exclude<ExportResolution, ExportResolution.CUSTOM>, number> = {
  [ExportResolution.RES_720P]: 720,
  [ExportResolution.RES_1080P]: 1080,
  [ExportResolution.RES_4K]: 2160,
};

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

/** Output size for a preset: the shorter side gets the preset height, the aspect ratio of the project is kept. */
export function outputSize(
  resolution: Exclude<ExportResolution, ExportResolution.CUSTOM>,
  projectWidth: number,
  projectHeight: number
): { width: number; height: number } {
  const short = SHORT_SIDE[resolution];
  if (projectWidth >= projectHeight) {
    return { width: even((short * projectWidth) / projectHeight), height: short };
  }
  return { width: short, height: even((short * projectHeight) / projectWidth) };
}

export function buildRenderOptions(params: {
  resolution: Exclude<ExportResolution, ExportResolution.CUSTOM>;
  fps: number;
  quality: RenderQuality;
  projectWidth: number;
  projectHeight: number;
}): RenderOptions {
  const { width, height } = outputSize(params.resolution, params.projectWidth, params.projectHeight);
  return {
    format: ExportFormat.MP4,
    resolution: params.resolution,
    width,
    height,
    fps: params.fps,
    quality: params.quality,
  };
}

export async function queueRender(params: {
  projectId: string;
  workspaceId: string;
  options: RenderOptions;
  idempotencyKey: string;
}): Promise<RenderJobDto> {
  // workspaceId is only used client-side; the API derives it from the project
  const { projectId, workspaceId: _workspaceId, ...body } = params;
  const { data } = await api.post<ApiResponse<RenderJobDto>>(`/render/projects/${projectId}`, body);
  if (!data.data) throw new Error('The server did not return a render job.');
  return data.data;
}

export async function fetchJob(jobId: string): Promise<RenderJobDto> {
  const { data } = await api.get<ApiResponse<RenderJobDto>>(`/render/jobs/${jobId}`);
  if (!data.data) throw new Error('Render job not found.');
  return data.data;
}

export async function fetchProjectJobs(projectId: string): Promise<RenderJobDto[]> {
  const { data } = await api.get<ApiResponse<RenderJobDto[]>>(`/render/projects/${projectId}/jobs`);
  return data.data ?? [];
}

export async function cancelJob(jobId: string): Promise<void> {
  await api.post(`/render/jobs/${jobId}/cancel`);
}

let estimateEndpointMissing = false;

/**
 * Credits the render will cost. Prefers the server's GET /render/estimate (authoritative); when the
 * endpoint does not exist the documented default price (ceil(minutes * 5)) is computed locally.
 */
export async function fetchRenderEstimate(
  projectId: string,
  durationSeconds: number
): Promise<{ credits: number; source: 'server' | 'local' }> {
  const local = { credits: estimateRenderCredits(durationSeconds), source: 'local' as const };
  if (estimateEndpointMissing) return local;
  try {
    const { data } = await api.get<ApiResponse<Record<string, unknown>>>('/render/estimate', { params: { projectId } });
    const body = data.data ?? {};
    for (const key of ['credits', 'estimatedCredits', 'cost', 'estimatedCost']) {
      const value = body[key];
      if (typeof value === 'number' && Number.isFinite(value)) return { credits: value, source: 'server' };
    }
    return local;
  } catch (err) {
    if (getErrorStatus(err) === 404) estimateEndpointMissing = true;
    return local;
  }
}
