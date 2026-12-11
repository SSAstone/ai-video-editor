'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Film, Undo2, Redo2, ZoomIn, ZoomOut, Download, Save, CheckCircle2, AlertCircle, ChevronLeft } from 'lucide-react';
import { Button } from '../ui/button';
import { Slider } from '../ui/slider';
import { useEditorStore } from '../../stores/editor.store';
import { CreditsBadge } from '../CreditsBadge';

interface TopToolbarProps {
  onExportClick: () => void;
}

function SaveIndicator() {
  const saveStatus = useEditorStore((s) => s.saveStatus);
  const saveError = useEditorStore((s) => s.saveError);
  const saveTimeline = useEditorStore((s) => s.saveTimeline);

  if (saveStatus === 'saved') {
    return (
      <span className="flex items-center space-x-1 text-[11px] text-emerald-400 font-medium">
        <CheckCircle2 className="w-3.5 h-3.5" />
        <span className="hidden sm:inline">Saved</span>
      </span>
    );
  }
  if (saveStatus === 'saving') {
    return (
      <span className="flex items-center space-x-1 text-[11px] text-blue-400 font-medium animate-pulse">
        <span className="w-2 h-2 rounded-full bg-blue-400" />
        <span className="hidden sm:inline">Saving…</span>
      </span>
    );
  }
  if (saveStatus === 'unsaved') {
    return (
      <button
        onClick={() => void saveTimeline('Manual save')}
        className="flex items-center space-x-1 text-[11px] text-amber-400 hover:text-amber-300 font-medium"
        title="Save now (Ctrl/Cmd+S)"
      >
        <Save className="w-3.5 h-3.5" />
        <span className="hidden sm:inline">Unsaved</span>
      </button>
    );
  }
  return (
    <button
      onClick={() => void saveTimeline('Manual save')}
      className="flex items-center space-x-1 text-[11px] text-red-400 hover:text-red-300 font-medium"
      title={saveError ?? 'Save failed'}
    >
      <AlertCircle className="w-3.5 h-3.5" />
      <span className="hidden sm:inline">{saveStatus === 'conflict' ? 'Conflict' : 'Save failed – retry'}</span>
    </button>
  );
}

function ProjectTitle() {
  const projectName = useEditorStore((s) => s.projectName);
  const renameProject = useEditorStore((s) => s.renameProject);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(projectName);

  useEffect(() => setDraft(projectName), [projectName]);

  const commit = () => {
    setEditing(false);
    void renameProject(draft);
    setDraft(projectName);
  };

  return editing ? (
    <input
      autoFocus
      value={draft}
      maxLength={255}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
        if (e.key === 'Escape') {
          setDraft(projectName);
          setEditing(false);
        }
      }}
      className="text-sm font-semibold bg-gray-900 border border-blue-500 rounded px-1.5 py-0.5 text-white w-48 focus:outline-none"
    />
  ) : (
    <button
      onClick={() => setEditing(true)}
      className="text-sm font-semibold text-white tracking-tight max-w-[200px] truncate hover:text-blue-300"
      title="Rename project"
    >
      {projectName || 'Untitled Project'}
    </button>
  );
}

export function TopToolbar({ onExportClick }: TopToolbarProps) {
  const timeline = useEditorStore((s) => s.timeline);
  const canUndo = useEditorStore((s) => s.canUndo);
  const canRedo = useEditorStore((s) => s.canRedo);
  const undo = useEditorStore((s) => s.undo);
  const redo = useEditorStore((s) => s.redo);
  const zoom = useEditorStore((s) => s.zoom);
  const setZoom = useEditorStore((s) => s.setZoom);

  return (
    <header className="h-12 border-b border-gray-800 bg-[#0B0F17] px-4 flex items-center justify-between select-none z-30">
      <div className="flex items-center space-x-3">
        <Link href="/" className="text-gray-400 hover:text-white transition-colors p-1 rounded-md hover:bg-gray-800" title="Back to projects">
          <ChevronLeft className="w-5 h-5" />
        </Link>
        <div className="flex items-center space-x-2">
          <div className="w-6 h-6 rounded bg-blue-600 flex items-center justify-center">
            <Film className="w-3.5 h-3.5 text-white" />
          </div>
          <ProjectTitle />
        </div>
        <div className="flex items-center pl-2 border-l border-gray-800">
          <SaveIndicator />
        </div>
      </div>

      <div className="flex items-center space-x-2">
        <Button onClick={undo} disabled={!canUndo} variant="ghost" size="iconSm" title="Undo (Ctrl/Cmd+Z)" className="text-gray-400 hover:text-white disabled:opacity-30">
          <Undo2 className="w-4 h-4" />
        </Button>
        <Button onClick={redo} disabled={!canRedo} variant="ghost" size="iconSm" title="Redo (Ctrl/Cmd+Shift+Z)" className="text-gray-400 hover:text-white disabled:opacity-30">
          <Redo2 className="w-4 h-4" />
        </Button>

        <div className="h-4 w-px bg-gray-800 mx-1" />

        <div className="hidden md:flex items-center space-x-2 w-32">
          <ZoomOut className="w-3.5 h-3.5 text-gray-500 cursor-pointer hover:text-gray-300" onClick={() => setZoom(zoom - 15)} />
          <Slider value={[zoom]} min={10} max={300} step={5} onValueChange={([val]) => setZoom(val)} className="w-20" />
          <ZoomIn className="w-3.5 h-3.5 text-gray-500 cursor-pointer hover:text-gray-300" onClick={() => setZoom(zoom + 15)} />
        </div>
      </div>

      <div className="flex items-center space-x-3">
        {timeline && (
          <span className="text-[11px] font-mono text-gray-400 bg-gray-900 px-2 py-0.5 rounded border border-gray-800 hidden lg:inline">
            {timeline.width}×{timeline.height} • {timeline.fps}fps
          </span>
        )}
        <CreditsBadge />
        <Button
          onClick={onExportClick}
          size="sm"
          className="bg-blue-600 hover:bg-blue-500 text-white font-medium text-xs h-7 px-3.5 shadow-md shadow-blue-600/30 flex items-center space-x-1.5"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Export MP4</span>
        </Button>
      </div>
    </header>
  );
}
