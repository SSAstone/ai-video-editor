'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { RenderJobDto, RenderJobStatus, RenderOptions, SocketEvents } from '@ai-video-studio/shared-types';
import type { RenderProgressPayload, RenderCompletedPayload } from '@ai-video-studio/shared-types';
import { getErrorMessage, getErrorStatus } from '../lib/api';
import { socketClient } from '../lib/socket';
import { uuidv4 } from '../lib/uuid';
import { cancelJob, fetchJob, fetchProjectJobs, queueRender } from '../lib/render-client';
import { useEditorStore } from '../stores/editor.store';
import { useBillingStore } from '../stores/billing.store';

const POLL_INTERVAL_MS = 2000;

function isActive(job: RenderJobDto | null): boolean {
  return !!job && (job.status === RenderJobStatus.QUEUED || job.status === RenderJobStatus.PROCESSING);
}

interface RenderFailedPayload {
  jobId: string;
  message: string;
  cancelled: boolean;
}

/**
 * Tracks the render job of a project: resumes an active job, follows it over the socket (with a polling
 * fallback), and starts new jobs after making sure the timeline is saved.
 */
export function useRenderJob(projectId: string | null, workspaceId: string | null, enabled: boolean) {
  const [job, setJob] = useState<RenderJobDto | null>(null);
  const [recent, setRecent] = useState<RenderJobDto[]>([]);
  const [isStarting, setIsStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const idempotencyKey = useRef<string>(uuidv4());
  const refreshCredits = useBillingStore((s) => s.refresh);

  const jobId = job?.id ?? null;
  const active = isActive(job);

  const applyUpdate = useCallback(
    (id: string, patch: Partial<RenderJobDto>) =>
      setJob((current) => (current && current.id === id ? { ...current, ...patch } : current)),
    []
  );

  // resume / load history when the dialog opens
  useEffect(() => {
    if (!enabled || !projectId) return;
    let cancelled = false;
    fetchProjectJobs(projectId)
      .then((jobs) => {
        if (cancelled) return;
        const sorted = [...jobs].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        const running = sorted.find((j) => isActive(j));
        setJob((current) => current ?? running ?? null);
        setRecent(sorted.filter((j) => j.status === RenderJobStatus.COMPLETED && j.outputUrl).slice(0, 3));
      })
      .catch(() => undefined); // history is a convenience; starting a render does not depend on it
    return () => {
      cancelled = true;
    };
  }, [enabled, projectId]);

  // realtime updates
  useEffect(() => {
    if (!projectId || !jobId) return;
    const leave = socketClient.joinProject(projectId);
    const offProgress = socketClient.on<RenderProgressPayload>(SocketEvents.RENDER_PROGRESS, (p) => {
      if (p.jobId === jobId) applyUpdate(jobId, { status: RenderJobStatus.PROCESSING, progress: p.progress });
    });
    const offDone = socketClient.on<RenderCompletedPayload>(SocketEvents.RENDER_COMPLETED, (p) => {
      if (p.jobId !== jobId) return;
      applyUpdate(jobId, {
        status: RenderJobStatus.COMPLETED,
        progress: 100,
        outputUrl: p.outputUrl,
        outputSizeBytes: p.outputSizeBytes,
      });
      void refreshCredits();
    });
    const offFailed = socketClient.on<RenderFailedPayload>(SocketEvents.RENDER_FAILED, (p) => {
      if (p.jobId !== jobId) return;
      applyUpdate(jobId, {
        status: p.cancelled ? RenderJobStatus.CANCELLED : RenderJobStatus.FAILED,
        errorMessage: p.message,
      });
      void refreshCredits(); // failed / cancelled renders are refunded
    });
    return () => {
      offProgress();
      offDone();
      offFailed();
      leave();
    };
  }, [projectId, jobId, applyUpdate, refreshCredits]);

  // polling fallback while a job is active (covers a disconnected socket); always cleaned up
  useEffect(() => {
    if (!jobId || !active) return;
    const timer = setInterval(() => {
      fetchJob(jobId)
        .then((latest) => {
          setJob((current) => (current && current.id === latest.id ? latest : current));
          if (!isActive(latest)) void refreshCredits();
        })
        .catch(() => undefined);
    }, POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [jobId, active, refreshCredits]);

  const start = useCallback(
    async (options: RenderOptions) => {
      if (!projectId || !workspaceId) return;
      setError(null);
      setIsStarting(true);
      try {
        // the server renders what it has stored, so every local edit must be persisted first
        const saved = await useEditorStore.getState().flushSave();
        if (!saved) {
          const { saveStatus } = useEditorStore.getState();
          setError(
            saveStatus === 'conflict'
              ? 'This project was changed elsewhere. Reload it before exporting.'
              : 'Your latest edits could not be saved, so the export was not started. Please try again.'
          );
          return;
        }
        const queued = await queueRender({ projectId, workspaceId, options, idempotencyKey: idempotencyKey.current });
        idempotencyKey.current = uuidv4();
        setJob(queued);
        void refreshCredits();
      } catch (err) {
        setError(
          getErrorStatus(err) === 402
            ? 'Not enough credits to export this video.'
            : getErrorMessage(err, 'Failed to queue the render job.')
        );
      } finally {
        setIsStarting(false);
      }
    },
    [projectId, workspaceId, refreshCredits]
  );

  const cancel = useCallback(async () => {
    if (!jobId) return;
    try {
      await cancelJob(jobId);
      applyUpdate(jobId, { status: RenderJobStatus.CANCELLED });
      void refreshCredits();
    } catch (err) {
      setError(getErrorMessage(err, 'Could not cancel the render.'));
    }
  }, [jobId, applyUpdate, refreshCredits]);

  /** Back to the settings form (after a finished / failed job). */
  const reset = useCallback(() => {
    setJob(null);
    setError(null);
  }, []);

  /** New settings => a new logical request => a new idempotency key. */
  const resetIdempotency = useCallback(() => {
    idempotencyKey.current = uuidv4();
  }, []);

  return { job, recent, isStarting, error, start, cancel, reset, resetIdempotency };
}
