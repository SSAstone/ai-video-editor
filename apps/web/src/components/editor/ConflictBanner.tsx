'use client';

import React from 'react';
import { AlertTriangle } from 'lucide-react';
import { useEditorStore } from '../../stores/editor.store';
import { Button } from '../ui/button';

/** Shown when the server rejected a save with 409: someone else changed the project. */
export function ConflictBanner() {
  const saveStatus = useEditorStore((s) => s.saveStatus);
  const projectId = useEditorStore((s) => s.projectId);
  const loadProject = useEditorStore((s) => s.loadProject);
  const message = useEditorStore((s) => s.saveError);

  if (saveStatus !== 'conflict' || !projectId) return null;

  return (
    <div className="bg-red-950/80 border-b border-red-500/40 px-4 py-2 flex items-center justify-between text-xs text-red-100">
      <div className="flex items-center space-x-2">
        <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
        <span>
          This project was modified elsewhere (another tab or device). Your recent changes were not saved.
          {message ? ` (${message})` : ''}
        </span>
      </div>
      <Button
        size="sm"
        onClick={() => void loadProject(projectId)}
        className="bg-red-600 hover:bg-red-500 text-white text-xs h-7"
      >
        Reload latest version
      </Button>
    </div>
  );
}
