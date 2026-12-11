'use client';

import React, { useState } from 'react';
import { Wand2, Sparkles, ArrowRight, CheckCircle2, AlertTriangle } from 'lucide-react';
import type { AiEditPlan } from '@ai-video-studio/video-schema';
import { Button } from '../../ui/button';
import { useEditorStore } from '../../../stores/editor.store';
import { AiError, generatePlan } from '../../../lib/ai-client';

interface AiTabProps {
  onPlanGenerated: (plan: AiEditPlan) => void;
}

/** Example prompts only; nothing here is applied without the user reviewing the plan first. */
const EXAMPLE_PROMPTS = [
  'Add a title "Summer Vibe" at the beginning',
  'Trim 2 seconds from the end of the last clip',
  'Speed up the first clip by 1.5x',
  'Split the first clip in half',
];

export function AiTab({ onPlanGenerated }: AiTabProps) {
  const projectId = useEditorStore((s) => s.projectId);
  const flushSave = useEditorStore((s) => s.flushSave);
  const [prompt, setPrompt] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState<{ message: string; kind: AiError['kind'] } | null>(null);

  const handleGenerate = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || !projectId || isGenerating) return;
    setIsGenerating(true);
    setError(null);
    try {
      // the server plans against its stored timeline, so persist local edits first
      if (!(await flushSave())) {
        setError({ message: 'Your latest edits could not be saved. Resolve the save problem first.', kind: 'other' });
        return;
      }
      onPlanGenerated(await generatePlan(projectId, trimmed));
    } catch (err) {
      setError(
        err instanceof AiError
          ? { message: err.message, kind: err.kind }
          : { message: 'Failed to generate an edit plan.', kind: 'other' }
      );
    } finally {
      setIsGenerating(false);
    }
  };

  return (
    <div className="h-full flex flex-col p-3 space-y-4 overflow-y-auto">
      <div className="flex items-center space-x-2">
        <div className="w-7 h-7 rounded-lg bg-gradient-to-tr from-purple-600 to-indigo-500 flex items-center justify-center text-white shadow-md shadow-purple-500/20">
          <Wand2 className="w-4 h-4" />
        </div>
        <div>
          <span className="text-xs font-bold text-white block">AI Studio Assistant</span>
          <span className="text-[10px] text-gray-400">Prompt-driven video editing</span>
        </div>
      </div>

      <div className="space-y-2">
        <textarea
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          maxLength={2000}
          placeholder="Describe how you want to edit this video..."
          rows={3}
          className="w-full text-xs bg-gray-900 border border-gray-700/80 rounded-lg p-2.5 text-gray-200 placeholder:text-gray-500 focus:outline-none focus:ring-1 focus:ring-purple-500"
        />
        <Button
          onClick={() => void handleGenerate(prompt)}
          disabled={isGenerating || !prompt.trim()}
          size="sm"
          className="w-full bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white font-semibold text-xs shadow-md shadow-purple-600/30 flex items-center justify-center space-x-1.5"
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span>{isGenerating ? 'Generating plan…' : 'Generate AI Edit Plan'}</span>
        </Button>
      </div>

      {error && (
        <div
          className={`text-[11px] p-2.5 rounded-lg border flex items-start space-x-2 ${
            error.kind === 'not-configured'
              ? 'text-amber-300 bg-amber-500/10 border-amber-500/30'
              : 'text-red-300 bg-red-500/10 border-red-500/30'
          }`}
        >
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>{error.message}</span>
        </div>
      )}

      <div className="space-y-1.5">
        <span className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider block">Try asking</span>
        {EXAMPLE_PROMPTS.map((example) => (
          <button
            key={example}
            onClick={() => setPrompt(example)}
            className="w-full text-left p-2 rounded-lg border border-gray-800 bg-gray-900/60 hover:bg-gray-800/80 hover:border-purple-500/50 transition-all flex items-center justify-between text-xs text-gray-300 group"
          >
            <span>{example}</span>
            <ArrowRight className="w-3.5 h-3.5 text-gray-500 group-hover:text-purple-400 transition-all" />
          </button>
        ))}
      </div>

      <div className="mt-auto p-2.5 rounded-lg bg-gray-900/60 border border-gray-800 text-[10px] text-gray-400">
        <div className="font-semibold text-gray-300 mb-0.5 flex items-center space-x-1">
          <CheckCircle2 className="w-3 h-3 text-emerald-400" />
          <span>Review before applying</span>
        </div>
        The AI proposes validated timeline commands. Nothing changes until you approve the plan, and applying it is a single
        undoable step.
      </div>
    </div>
  );
}
