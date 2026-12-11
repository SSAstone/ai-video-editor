'use client';

import React, { useEffect, useState } from 'react';
import { Plus, Sparkles, Search, Video, Loader2 } from 'lucide-react';
import { useAuthStore } from '../stores/auth.store';
import { useProjects } from '../hooks/useProjects';
import { TopNav } from '../components/dashboard/TopNav';
import { ProjectGrid } from '../components/dashboard/ProjectGrid';
import { CreateProjectModal } from '../components/dashboard/CreateProjectModal';
import { TemplateGallery } from '../components/dashboard/TemplateGallery';
import { VerifyEmailBanner } from '../components/dashboard/VerifyEmailBanner';
import { AuthPortal } from '../components/auth/AuthPortal';
import { Toaster } from '../components/ui/Toaster';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';

export default function DashboardPage() {
  const { workspace, isAuthenticated, isLoading, initAuth } = useAuthStore();
  const { projects, isLoading: loadingProjects, error, reload, duplicate, remove, rename, add } = useProjects(workspace?.id);
  const [searchQuery, setSearchQuery] = useState('');
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);

  useEffect(() => {
    initAuth();
  }, [initAuth]);

  if (isLoading) {
    return (
      <div className="min-h-screen bg-[#070A0F] flex items-center justify-center">
        <Loader2 className="w-8 h-8 text-blue-500 animate-spin" />
      </div>
    );
  }

  if (!isAuthenticated) return <AuthPortal />;

  const filtered = projects.filter((p) => p.name.toLowerCase().includes(searchQuery.toLowerCase()));

  return (
    <div className="min-h-screen bg-[#0B0F17] flex flex-col">
      <TopNav onCreateProject={() => setIsCreateModalOpen(true)} />

      <main className="flex-1 max-w-7xl w-full mx-auto px-6 py-8">
        <VerifyEmailBanner />

        <div className="relative rounded-2xl bg-gradient-to-r from-blue-900/40 via-indigo-900/30 to-purple-900/20 border border-blue-500/20 p-8 mb-10 overflow-hidden shadow-2xl">
          <div className="relative z-10 max-w-2xl">
            <div className="inline-flex items-center space-x-1.5 bg-blue-500/20 border border-blue-500/30 text-blue-300 text-xs font-semibold px-2.5 py-1 rounded-full mb-3">
              <Sparkles className="w-3.5 h-3.5" />
              <span>Local-first video editing</span>
            </div>
            <h1 className="text-3xl font-extrabold text-white tracking-tight sm:text-4xl">Turn ideas into videos in minutes.</h1>
            <p className="mt-2 text-sm text-gray-300 leading-relaxed">
              Multi-track timeline, frame-accurate trimming, local FFmpeg rendering and prompt-driven AI edits.
            </p>
            <div className="mt-5">
              <Button
                onClick={() => setIsCreateModalOpen(true)}
                className="bg-blue-600 hover:bg-blue-500 text-white font-semibold text-xs h-9 px-5 shadow-lg shadow-blue-600/30"
              >
                <Plus className="w-4 h-4 mr-1.5" />
                Create Blank Project
              </Button>
            </div>
          </div>
        </div>

        {workspace && <TemplateGallery workspaceId={workspace.id} />}

        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 mb-6">
          <div>
            <h2 className="text-xl font-bold text-white tracking-tight">Recent Projects</h2>
            <p className="text-xs text-gray-400 mt-0.5">Manage and edit your timeline compositions</p>
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" />
            <Input
              placeholder="Search projects..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-9 h-9 text-xs bg-gray-900/80 border-gray-800 text-gray-200"
            />
          </div>
        </div>

        {error && (
          <div className="mb-4 p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-red-300 text-xs flex items-center justify-between">
            <span>{error}</span>
            <button onClick={() => void reload()} className="font-semibold hover:underline">
              Retry
            </button>
          </div>
        )}

        {loadingProjects && projects.length === 0 ? (
          <Loader2 className="w-6 h-6 animate-spin text-gray-500" />
        ) : filtered.length > 0 ? (
          <ProjectGrid projects={filtered} onDuplicate={duplicate} onDelete={remove} onRename={rename} />
        ) : (
          !error && (
            <div className="rounded-2xl border border-dashed border-gray-800 bg-gray-900/30 p-12 text-center flex flex-col items-center justify-center">
              <div className="w-14 h-14 rounded-full bg-gray-800/80 border border-gray-700/60 flex items-center justify-center mb-3 text-gray-400">
                <Video className="w-7 h-7" />
              </div>
              <h3 className="text-base font-semibold text-white">{searchQuery ? 'No matching projects' : 'No projects yet'}</h3>
              <p className="text-xs text-gray-400 max-w-sm mt-1 mb-5">
                Start with a blank canvas or pick a template to begin cutting your next video.
              </p>
              <Button onClick={() => setIsCreateModalOpen(true)} className="bg-blue-600 hover:bg-blue-500 text-white font-medium text-xs px-5">
                <Plus className="w-4 h-4 mr-1.5" />
                Start New Video
              </Button>
            </div>
          )
        )}
      </main>

      <CreateProjectModal isOpen={isCreateModalOpen} onClose={() => setIsCreateModalOpen(false)} onProjectCreated={add} />
      <Toaster />
    </div>
  );
}
