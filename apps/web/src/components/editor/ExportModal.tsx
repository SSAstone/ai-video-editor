'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { Download, CheckCircle2, AlertCircle, Loader2, Coins } from 'lucide-react';
import { ExportResolution, RenderJobStatus } from '@ai-video-studio/shared-types';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from '../ui/dialog';
import { Button } from '../ui/button';
import { Label } from '../ui/label';
import { useEditorStore } from '../../stores/editor.store';
import { useAuthStore } from '../../stores/auth.store';
import { useBillingStore } from '../../stores/billing.store';
import { useRenderJob } from '../../hooks/useRenderJob';
import { buildRenderOptions, fetchRenderEstimate, RenderQuality } from '../../lib/render-client';
import { getPlayableDuration } from '../../lib/timeline-utils';
import { resolveMediaUrl } from '../../lib/media';

interface ExportModalProps {
  isOpen: boolean;
  onClose: () => void;
}

type Preset = Exclude<ExportResolution, ExportResolution.CUSTOM>;

const RESOLUTIONS: { id: Preset; label: string }[] = [
  { id: ExportResolution.RES_720P, label: '720p HD' },
  { id: ExportResolution.RES_1080P, label: '1080p FHD' },
  { id: ExportResolution.RES_4K, label: '4K Ultra' },
];
const FPS_OPTIONS = [24, 30, 60];
const QUALITIES: { id: RenderQuality; label: string }[] = [
  { id: 'fast', label: 'Fast' },
  { id: 'balanced', label: 'Balanced' },
  { id: 'high', label: 'High' },
];

function OptionGrid<T extends string | number>({
  options,
  value,
  onChange,
}: {
  options: { id: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
      {options.map((o) => (
        <button
          key={String(o.id)}
          type="button"
          onClick={() => onChange(o.id)}
          className={`py-2 px-3 rounded-lg border text-xs font-semibold transition-all ${
            value === o.id
              ? 'border-blue-500 bg-blue-600/20 text-white ring-1 ring-blue-500'
              : 'border-gray-800 bg-gray-800/60 text-gray-400 hover:text-white'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function ExportModal({ isOpen, onClose }: ExportModalProps) {
  const projectId = useEditorStore((s) => s.projectId);
  const projectName = useEditorStore((s) => s.projectName);
  const timeline = useEditorStore((s) => s.timeline);
  const saveStatus = useEditorStore((s) => s.saveStatus);
  const projectWorkspaceId = useEditorStore((s) => s.workspaceId);
  const authWorkspaceId = useAuthStore((s) => s.workspace?.id ?? null);
  const workspaceId = projectWorkspaceId ?? authWorkspaceId;
  const balance = useBillingStore((s) => s.balance);
  const refreshCredits = useBillingStore((s) => s.refresh);

  const [resolution, setResolution] = useState<Preset>(ExportResolution.RES_1080P);
  const [fps, setFps] = useState(timeline?.fps ?? 30);
  const [quality, setQuality] = useState<RenderQuality>('balanced');
  const [estimate, setEstimate] = useState<{ credits: number; source: 'server' | 'local' } | null>(null);

  const { job, recent, isStarting, error, start, cancel, reset, resetIdempotency } = useRenderJob(
    projectId,
    workspaceId,
    isOpen
  );

  const duration = useMemo(() => (timeline ? getPlayableDuration(timeline) : 0), [timeline]);
  const fpsChoices = useMemo(() => (FPS_OPTIONS.includes(fps) ? FPS_OPTIONS : [...FPS_OPTIONS, fps].sort((a, b) => a - b)), [fps]);

  useEffect(() => {
    if (!isOpen || !workspaceId) return;
    void refreshCredits(workspaceId);
  }, [isOpen, workspaceId, refreshCredits]);

  useEffect(() => {
    if (!isOpen || !projectId) return;
    let cancelled = false;
    void fetchRenderEstimate(projectId, duration).then((e) => !cancelled && setEstimate(e));
    return () => {
      cancelled = true;
    };
  }, [isOpen, projectId, duration]);

  const insufficient = estimate !== null && balance !== null && balance < estimate.credits;
  const status = job?.status;
  const isRunning = status === RenderJobStatus.QUEUED || status === RenderJobStatus.PROCESSING;
  const progress = Math.round(job?.progress ?? 0);

  const handleStart = () => {
    if (!timeline) return;
    void start(
      buildRenderOptions({ resolution, fps, quality, projectWidth: timeline.width, projectHeight: timeline.height })
    );
  };

  const outputSize = timeline
    ? buildRenderOptions({ resolution, fps, quality, projectWidth: timeline.width, projectHeight: timeline.height })
    : null;

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md bg-gray-900 border-gray-800 text-white">
        <DialogHeader>
          <DialogTitle className="flex items-center space-x-2 text-base">
            <Download className="w-5 h-5 text-blue-500" />
            <span>Export Video</span>
          </DialogTitle>
          <DialogDescription className="text-gray-400 text-xs">
            Render your composition into an MP4 video using local FFmpeg.
          </DialogDescription>
        </DialogHeader>

        {!job && (
          <div className="space-y-4 pt-2">
            <div className="space-y-1.5">
              <Label>Resolution</Label>
              <OptionGrid
                options={RESOLUTIONS}
                value={resolution}
                onChange={(v) => {
                  setResolution(v);
                  resetIdempotency();
                }}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Frame rate</Label>
              <OptionGrid
                options={fpsChoices.map((f) => ({ id: f, label: `${f} FPS` }))}
                value={fps}
                onChange={(v) => {
                  setFps(v);
                  resetIdempotency();
                }}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Quality</Label>
              <OptionGrid
                options={QUALITIES}
                value={quality}
                onChange={(v) => {
                  setQuality(v);
                  resetIdempotency();
                }}
              />
            </div>

            <div className="p-3 rounded-lg bg-gray-800/50 border border-gray-700/60 text-[11px] text-gray-300 space-y-1">
              <div className="flex justify-between">
                <span className="text-gray-400">Duration</span>
                <span className="font-mono">{duration.toFixed(2)}s</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-400">Output</span>
                <span className="font-mono">
                  {outputSize ? `${outputSize.width}×${outputSize.height}` : '—'} • MP4 (H.264 + AAC)
                </span>
              </div>
              <div className="flex justify-between items-center pt-1 border-t border-gray-700/60">
                <span className="text-gray-400 flex items-center space-x-1">
                  <Coins className="w-3 h-3 text-amber-400" />
                  <span>Estimated cost{estimate?.source === 'local' ? ' (approx.)' : ''}</span>
                </span>
                <span className="font-mono font-semibold text-amber-300">
                  {estimate ? `${estimate.credits} credits` : '…'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-400">Your balance</span>
                <span className={`font-mono ${insufficient ? 'text-red-400' : 'text-gray-200'}`}>
                  {balance === null ? '…' : `${balance} credits`}
                </span>
              </div>
            </div>

            {duration <= 0 && (
              <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs">
                The timeline is empty. Add at least one clip before exporting.
              </div>
            )}
            {insufficient && (
              <div className="p-2.5 rounded-lg bg-red-500/10 border border-red-500/30 text-red-300 text-xs">
                You do not have enough credits for this export.
              </div>
            )}
            {saveStatus === 'conflict' && (
              <div className="p-2.5 rounded-lg bg-red-500/10 border border-red-500/30 text-red-300 text-xs">
                This project was changed elsewhere. Reload it before exporting.
              </div>
            )}
            {error && (
              <div className="p-2.5 rounded-lg bg-red-500/10 border border-red-500/30 text-red-400 text-xs">{error}</div>
            )}

            {recent.length > 0 && (
              <div className="space-y-1">
                <Label>Previous exports</Label>
                {recent.map((r) => (
                  <a
                    key={r.id}
                    href={resolveMediaUrl(r.outputUrl)}
                    download={`${projectName || 'video'}.mp4`}
                    className="flex items-center justify-between text-[11px] text-gray-300 hover:text-white bg-gray-800/40 rounded px-2 py-1.5"
                  >
                    <span>
                      {r.options.width}×{r.options.height} • {new Date(r.createdAt).toLocaleString()}
                    </span>
                    <Download className="w-3 h-3" />
                  </a>
                ))}
              </div>
            )}
          </div>
        )}

        {isRunning && (
          <div className="py-6 flex flex-col items-center justify-center space-y-4 text-center">
            <Loader2 className="w-10 h-10 text-blue-500 animate-spin" />
            <div>
              <div className="text-sm font-semibold text-white">
                {status === RenderJobStatus.QUEUED ? 'Waiting for a render worker…' : 'Rendering with FFmpeg…'}
              </div>
              <div className="text-xs text-gray-400 mt-0.5">You can close this dialog; the render continues.</div>
            </div>
            <div className="w-full bg-gray-800 rounded-full h-2.5 overflow-hidden">
              <div className="bg-blue-600 h-2.5 rounded-full transition-all duration-300" style={{ width: `${progress}%` }} />
            </div>
            <span className="text-xs font-mono font-semibold text-blue-400">{progress}%</span>
          </div>
        )}

        {status === RenderJobStatus.COMPLETED && job?.outputUrl && (
          <div className="py-6 flex flex-col items-center justify-center space-y-4 text-center">
            <div className="w-12 h-12 rounded-full bg-emerald-500/20 border border-emerald-500/40 text-emerald-400 flex items-center justify-center">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <div>
              <div className="text-base font-bold text-white">Render complete</div>
              <div className="text-xs text-gray-400 mt-0.5">Your video is ready to download.</div>
            </div>
            <a href={resolveMediaUrl(job.outputUrl)} download={`${projectName || 'video'}.mp4`} className="w-full">
              <Button className="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-semibold">
                <Download className="w-4 h-4 mr-2" />
                Download MP4
              </Button>
            </a>
          </div>
        )}

        {(status === RenderJobStatus.FAILED || status === RenderJobStatus.CANCELLED) && (
          <div className="py-6 flex flex-col items-center justify-center space-y-3 text-center">
            <div className="w-12 h-12 rounded-full bg-red-500/20 border border-red-500/40 text-red-400 flex items-center justify-center">
              <AlertCircle className="w-6 h-6" />
            </div>
            <div className="text-sm font-bold text-white">
              {status === RenderJobStatus.CANCELLED ? 'Render cancelled' : 'Render failed'}
            </div>
            {job?.errorMessage && <div className="text-xs text-red-300 max-w-sm break-words">{job.errorMessage}</div>}
            <div className="text-[11px] text-gray-400">Credits for unfinished renders are refunded automatically.</div>
          </div>
        )}

        <DialogFooter className="pt-2">
          {!job && (
            <>
              <Button variant="outline" onClick={onClose} size="sm">
                Cancel
              </Button>
              <Button
                onClick={handleStart}
                disabled={isStarting || duration <= 0 || insufficient || saveStatus === 'conflict' || !workspaceId}
                size="sm"
                className="bg-blue-600 hover:bg-blue-500 text-white font-semibold shadow-md shadow-blue-600/30"
              >
                {isStarting ? 'Starting…' : 'Start Export'}
              </Button>
            </>
          )}
          {isRunning && (
            <>
              <Button variant="outline" onClick={() => void cancel()} size="sm">
                Cancel render
              </Button>
              <Button variant="outline" onClick={onClose} size="sm">
                Close
              </Button>
            </>
          )}
          {job && !isRunning && (
            <>
              <Button variant="outline" onClick={reset} size="sm">
                {status === RenderJobStatus.COMPLETED ? 'Export again' : 'Try again'}
              </Button>
              <Button variant="outline" onClick={onClose} size="sm">
                Close
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
