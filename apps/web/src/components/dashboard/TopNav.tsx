'use client';

import React from 'react';
import { useAuthStore } from '../../stores/auth.store';
import { Film, LogOut, Plus } from 'lucide-react';
import { Button } from '../ui/button';
import { CreditsBadge } from '../CreditsBadge';
import Link from 'next/link';

export function TopNav({
  onCreateProject,
}: {
  onCreateProject: () => void;
}) {
  const { user, workspace, workspaces, setWorkspace, logout } = useAuthStore();

  return (
    <header className="h-14 border-b border-gray-800 bg-gray-900/60 backdrop-blur px-6 flex items-center justify-between sticky top-0 z-40">
      <div className="flex items-center space-x-6">
        <Link href="/" className="flex items-center space-x-2.5">
          <div className="w-8 h-8 rounded-lg bg-gradient-to-tr from-blue-600 to-indigo-500 flex items-center justify-center shadow-lg shadow-blue-500/20">
            <Film className="w-4 h-4 text-white" />
          </div>
          <div className="flex items-center space-x-1.5">
            <span className="font-bold text-white text-base tracking-tight">AI Video Studio</span>
            <span className="text-[10px] bg-blue-500/20 text-blue-400 font-semibold px-1.5 py-0.5 rounded border border-blue-500/30">
              PRO
            </span>
          </div>
        </Link>

        {workspace && (
          <div className="hidden sm:flex items-center space-x-2 bg-gray-800/80 px-3 py-1 rounded-md text-xs font-medium text-gray-300 border border-gray-700/60">
            <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
            {workspaces.length > 1 ? (
              <select
                value={workspace.id}
                onChange={(e) => {
                  const next = workspaces.find((w) => w.id === e.target.value);
                  if (next) setWorkspace(next);
                }}
                className="bg-transparent focus:outline-none cursor-pointer"
                aria-label="Workspace"
              >
                {workspaces.map((w) => (
                  <option key={w.id} value={w.id} className="bg-gray-900">
                    {w.name}
                  </option>
                ))}
              </select>
            ) : (
              <span>{workspace.name}</span>
            )}
          </div>
        )}
      </div>

      <div className="flex items-center space-x-3">
        <CreditsBadge />

        <Button
          onClick={onCreateProject}
          size="sm"
          className="bg-blue-600 hover:bg-blue-500 text-white font-medium text-xs h-8 px-3.5 shadow-md shadow-blue-600/25"
        >
          <Plus className="w-3.5 h-3.5 mr-1" />
          New Project
        </Button>

        {user && (
          <div className="flex items-center space-x-2 pl-2 border-l border-gray-800">
            <div className="w-7 h-7 rounded-full bg-blue-700/50 border border-blue-500/40 flex items-center justify-center text-xs font-bold text-white">
              {user.fullName ? user.fullName[0].toUpperCase() : 'U'}
            </div>
            <span className="text-xs text-gray-300 hidden md:inline">{user.fullName}</span>
            <Button
              onClick={() => void logout()}
              variant="ghost"
              size="iconSm"
              className="text-gray-400 hover:text-red-400"
              title="Sign out"
            >
              <LogOut className="w-3.5 h-3.5" />
            </Button>
          </div>
        )}
      </div>
    </header>
  );
}

