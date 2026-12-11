'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { Loader2, AlertTriangle } from 'lucide-react';
import type { AiEditPlan } from '@ai-video-studio/video-schema';
import { useEditorStore } from '../../../stores/editor.store';
import { useAuthStore } from '../../../stores/auth.store';
import { TopToolbar } from '../../../components/editor/TopToolbar';
import { LeftSidebar } from '../../../components/editor/LeftSidebar';
import { PreviewPlayer } from '../../../components/editor/PreviewPlayer';
import { PropertiesPanel } from '../../../components/editor/PropertiesPanel';
import { Timeline } from '../../../components/editor/Timeline';
import { ExportModal } from '../../../components/editor/ExportModal';
import { AiPlanModal } from '../../../components/editor/AiPlanModal';
import { ConflictBanner } from '../../../components/editor/ConflictBanner';
import { Toaster } from '../../../components/ui/Toaster';
import { useEditorShortcuts } from '../../../hooks/useEditorShortcuts';
import { useUnsavedGuard } from '../../../hooks/useUnsavedGuard';
import { socketClient } from '../../../lib/socket';

export default function EditorPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const projectId = params?.id;

  const initAuth = useAuthStore((s) => s.initAuth);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const authLoading = useAuthStore((s) => s.isLoading);
  const loadProject = useEditorStore((s) => s.loadProject);
  const closeProject = useEditorStore((s) => s.closeProject);
  const loadStatus = useEditorStore((s) => s.loadStatus);
  const loadError = useEditorStore((s) => s.loadError);

  const [isExportOpen, setIsExportOpen] = useState(false);
  const [activeAiPlan, setActiveAiPlan] = useState<AiEditPlan | null>(null);

  useEditorShortcuts();
  useUnsavedGuard();

  useEffect(() => {
    initAuth();
  }, [initAuth]);

  useEffect(() => {
    if (!authLoading && !isAuthenticated) router.replace('/');
  }, [authLoading, isAuthenticated, router]);

  useEffect(() => {
    if (!projectId || !isAuthenticated) return;
    void loadProject(projectId);
    const leaveRoom = socketClient.joinProject(projectId);
    return () => {
      leaveRoom();
      void closeProject(); // flushes pending edits first
    };
  }, [projectId, isAuthenticated, loadProject, closeProject]);

  if (authLoading || !isAuthenticated || loadStatus === 'idle' || loadStatus === 'loading') {
    return (
      <div className="h-screen w-screen bg-[#070A0F] flex flex-col items-center justify-center text-white space-y-3">
        <Loader2 className="w-8 h-8 text-blue-500 animate-spin" />
        <span className="text-xs font-semibold text-gray-400">Loading Video Studio Timeline...</span>
      </div>
    );
  }

  if (loadStatus === 'error') {
    return (
      <div className="h-screen w-screen bg-[#070A0F] flex flex-col items-center justify-center text-white space-y-4 p-6 text-center">
        <AlertTriangle className="w-10 h-10 text-red-400" />
        <div className="text-sm font-semibold">{loadError ?? 'Failed to load the project.'}</div>
        <div className="flex space-x-3 text-xs">
          <button
            onClick={() => projectId && void loadProject(projectId)}
            className="px-3 py-1.5 rounded-md bg-blue-600 hover:bg-blue-500 text-white font-medium"
          >
            Retry
          </button>
          <Link href="/" className="px-3 py-1.5 rounded-md border border-gray-700 text-gray-300 hover:bg-gray-800">
            Back to projects
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="h-screen w-screen bg-[#070A0F] flex flex-col overflow-hidden select-none font-sans text-gray-100">
      <TopToolbar onExportClick={() => setIsExportOpen(true)} />
      <ConflictBanner />

      <div className="flex-1 flex min-h-0 overflow-hidden">
        <LeftSidebar onPlanGenerated={setActiveAiPlan} />
        <PreviewPlayer />
        <PropertiesPanel />
      </div>

      <Timeline />

      <ExportModal isOpen={isExportOpen} onClose={() => setIsExportOpen(false)} />
      <AiPlanModal plan={activeAiPlan} isOpen={activeAiPlan !== null} onClose={() => setActiveAiPlan(null)} />
      <Toaster />
    </div>
  );
}
