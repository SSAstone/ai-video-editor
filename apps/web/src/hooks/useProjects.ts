'use client';

import { useCallback, useEffect, useState } from 'react';
import type { ApiResponse } from '@ai-video-studio/shared-types';
import { api, getErrorMessage } from '../lib/api';
import type { ProjectCardItem } from '../components/dashboard/ProjectGrid';
import { notify } from '../stores/notice.store';

/** Projects of a workspace plus the mutations the dashboard needs. */
export function useProjects(workspaceId: string | undefined) {
  const [projects, setProjects] = useState<ProjectCardItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    if (!workspaceId) return;
    setIsLoading(true);
    setError(null);
    try {
      const { data } = await api.get<ApiResponse<ProjectCardItem[]>>('/projects', { params: { workspaceId } });
      setProjects(data.data ?? []);
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to load projects.'));
    } finally {
      setIsLoading(false);
    }
  }, [workspaceId]);

  useEffect(() => {
    setProjects([]);
    void reload();
  }, [reload]);

  const duplicate = async (id: string) => {
    try {
      await api.post(`/projects/${id}/duplicate`);
      await reload();
    } catch (err) {
      notify.error(getErrorMessage(err, 'Failed to duplicate the project.'));
    }
  };

  const remove = async (id: string) => {
    try {
      await api.delete(`/projects/${id}`);
      setProjects((prev) => prev.filter((p) => p.id !== id));
    } catch (err) {
      notify.error(getErrorMessage(err, 'Failed to delete the project.'));
    }
  };

  const rename = async (id: string, name: string) => {
    try {
      await api.patch(`/projects/${id}`, { name });
      setProjects((prev) => prev.map((p) => (p.id === id ? { ...p, name } : p)));
    } catch (err) {
      notify.error(getErrorMessage(err, 'Failed to rename the project.'));
    }
  };

  const add = (project: ProjectCardItem) => setProjects((prev) => [project, ...prev]);

  return { projects, isLoading, error, reload, duplicate, remove, rename, add };
}
