'use client';

import React, { useState } from 'react';
import { Wand2, CheckCircle2, XCircle, Clock, Layers, AlertTriangle } from 'lucide-react';
import type { AiEditPlan } from '@ai-video-studio/video-schema';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from '../ui/dialog';
import { Button } from '../ui/button';
import { useEditorStore } from '../../stores/editor.store';
import { AiError, applyPlan, rejectPlan } from '../../lib/ai-client';
import { notify } from '../../stores/notice.store';

interface AiPlanModalProps {
  plan: AiEditPlan | null;
  isOpen: boolean;
  onClose: () => void;
}

function describeCommand(cmd: AiEditPlan['commands'][number]): string {
  switch (cmd.type) {
    case 'ADD_CLIP':
      return `Add ${cmd.payload.clip.type} clip "${cmd.payload.clip.name}"`;
    case 'REMOVE_CLIP':
      return 'Remove a clip';
    case 'MOVE_CLIP':
      return `Move a clip to ${cmd.payload.newStart.toFixed(2)}s`;
    case 'TRIM_CLIP':
      return `Trim a clip to ${cmd.payload.newDuration.toFixed(2)}s`;
    case 'SPLIT_CLIP':
      return `Split a clip at ${cmd.payload.splitTime.toFixed(2)}s`;
    case 'UPDATE_CLIP':
      return `Update clip: ${Object.keys(cmd.payload.updates).join(', ') || 'properties'}`;
    case 'ADD_TRACK':
      return `Add ${cmd.payload.track.type} track`;
    case 'REMOVE_TRACK':
      return 'Remove a track';
  }
}

export function AiPlanModal({ plan, isOpen, onClose }: AiPlanModalProps) {
  const projectId = useEditorStore((s) => s.projectId);
  const replaceTimeline = useEditorStore((s) => s.replaceTimeline);
  const [isApplying, setIsApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!plan) return null;

  const handleApply = async () => {
    if (!projectId) return;
    setIsApplying(true);
    setError(null);
    try {
      const { timeline, version } = await applyPlan(projectId, plan.id);
      // the server already persisted the result: load it as ONE undoable step
      replaceTimeline(timeline, version, true);
      notify.success('AI edits applied. Press Ctrl/Cmd+Z to undo them.');
      onClose();
    } catch (err) {
      setError(err instanceof AiError ? err.message : 'Failed to apply the plan.');
    } finally {
      setIsApplying(false);
    }
  };

  const handleReject = async () => {
    if (projectId) await rejectPlan(projectId, plan.id);
    setError(null);
    onClose();
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && !isApplying && void handleReject()}>
      <DialogContent className="sm:max-w-lg bg-gray-900 border-gray-800 text-white">
        <DialogHeader>
          <DialogTitle className="flex items-center space-x-2 text-base text-purple-400">
            <Wand2 className="w-5 h-5" />
            <span>Review AI Proposed Edits</span>
          </DialogTitle>
          <DialogDescription className="text-gray-400 text-xs">
            Review the actions planned by AI before applying them to your timeline.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 pt-2">
          <div className="p-3 rounded-lg bg-gray-950 border border-gray-800">
            <span className="text-[10px] uppercase font-semibold text-gray-500 block">Your prompt</span>
            <span className="text-xs text-gray-200 font-medium italic mt-0.5 block">“{plan.prompt}”</span>
          </div>

          <div className="p-3.5 rounded-lg bg-purple-950/30 border border-purple-500/30">
            <span className="text-[10px] uppercase font-semibold text-purple-400 block mb-1">AI analysis</span>
            <p className="text-xs text-purple-100 leading-relaxed">{plan.explanation}</p>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs font-semibold text-gray-300">
              <span className="flex items-center space-x-1">
                <Layers className="w-3.5 h-3.5 text-blue-400" />
                <span>Planned operations ({plan.commands.length})</span>
              </span>
              {plan.durationDelta !== 0 && (
                <span className="text-[11px] font-mono text-gray-400 flex items-center space-x-1">
                  <Clock className="w-3 h-3 text-amber-400" />
                  <span>
                    Duration change: {plan.durationDelta > 0 ? '+' : ''}
                    {plan.durationDelta}s
                  </span>
                </span>
              )}
            </div>

            <div className="max-h-40 overflow-y-auto space-y-1.5 pr-1">
              {plan.commands.map((cmd, idx) => (
                <div key={idx} className="p-2 rounded bg-gray-800/60 border border-gray-700/50 flex items-center text-xs">
                  <span className="w-5 h-5 mr-2 rounded bg-blue-600/20 text-blue-400 font-mono text-[10px] flex items-center justify-center font-bold shrink-0">
                    {idx + 1}
                  </span>
                  <span className="text-gray-200">{describeCommand(cmd)}</span>
                </div>
              ))}
            </div>
          </div>

          {error && (
            <div className="flex items-start space-x-2 p-2.5 rounded-lg bg-red-500/10 border border-red-500/30 text-red-300 text-xs">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}
        </div>

        <DialogFooter className="pt-3">
          <Button variant="outline" onClick={() => void handleReject()} disabled={isApplying} size="sm" className="border-gray-700 text-gray-300">
            <XCircle className="w-3.5 h-3.5 mr-1.5 text-gray-400" />
            Reject & Discard
          </Button>
          <Button
            onClick={() => void handleApply()}
            disabled={isApplying}
            size="sm"
            className="bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white font-semibold shadow-md shadow-purple-600/30"
          >
            <CheckCircle2 className="w-3.5 h-3.5 mr-1.5" />
            {isApplying ? 'Applying…' : 'Approve & Apply Edits'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
