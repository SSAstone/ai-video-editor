import { AiEditPlan, Timeline, TimelineSchema } from '@ai-video-studio/video-schema';
import type { ApiResponse } from '@ai-video-studio/shared-types';
import { api, getErrorMessage, getErrorStatus } from './api';

export class AiError extends Error {
  constructor(
    message: string,
    public readonly kind: 'not-configured' | 'insufficient-credits' | 'invalid-response' | 'other'
  ) {
    super(message);
    this.name = 'AiError';
  }
}

function toAiError(err: unknown, fallback: string): AiError {
  const status = getErrorStatus(err);
  if (status === 503) {
    return new AiError('AI is not configured on this server. Ask an administrator to set up an AI provider.', 'not-configured');
  }
  if (status === 402) return new AiError(getErrorMessage(err, 'Not enough credits for this AI action.'), 'insufficient-credits');
  return new AiError(getErrorMessage(err, fallback), 'other');
}

/** Asks the server for an edit plan. The plan is stored server-side and referenced by its id afterwards. */
export async function generatePlan(projectId: string, prompt: string): Promise<AiEditPlan> {
  try {
    const { data } = await api.post<ApiResponse<AiEditPlan>>(`/ai/projects/${projectId}/plan`, { prompt });
    const plan = data.data;
    if (!plan || typeof plan.id !== 'string' || !Array.isArray(plan.commands)) {
      throw new AiError('The server returned an unreadable plan.', 'invalid-response');
    }
    return plan;
  } catch (err) {
    throw err instanceof AiError ? err : toAiError(err, 'Failed to generate an edit plan. Try another prompt.');
  }
}

export interface AppliedPlan {
  timeline: Timeline;
  version: number | null;
}

/** Applies a stored plan on the server and returns the resulting timeline. */
export async function applyPlan(projectId: string, planId: string): Promise<AppliedPlan> {
  try {
    const { data } = await api.post<ApiResponse<unknown>>(`/ai/projects/${projectId}/plans/${planId}/apply`);
    const payload = data.data as { timeline?: unknown; version?: number } | undefined;
    const parsed = TimelineSchema.safeParse(payload && 'timeline' in payload ? payload.timeline : payload);
    if (!parsed.success) throw new AiError('The server returned an invalid timeline for this plan.', 'invalid-response');
    const version = typeof payload?.version === 'number' ? payload.version : (parsed.data.version ?? null);
    return { timeline: parsed.data, version };
  } catch (err) {
    throw err instanceof AiError ? err : toAiError(err, 'Failed to apply the plan.');
  }
}

export async function rejectPlan(projectId: string, planId: string): Promise<void> {
  try {
    await api.post(`/ai/projects/${projectId}/plans/${planId}/reject`);
  } catch {
    // rejecting is best effort: an unreachable server must not block the user from closing the dialog
  }
}
