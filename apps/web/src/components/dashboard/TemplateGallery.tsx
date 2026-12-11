'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { LayoutTemplate, Loader2 } from 'lucide-react';
import type { ApiResponse } from '@ai-video-studio/shared-types';
import { api, getErrorMessage } from '../../lib/api';
import { notify } from '../../stores/notice.store';
import { Button } from '../ui/button';
import { resolveMediaUrl } from '../../lib/media';

interface TemplateItem {
  id: string;
  name: string;
  description?: string | null;
  category: string;
  thumbnailUrl?: string | null;
  aspectRatio: string;
}

/** Templates from GET /templates; "Use template" creates a project via POST /templates/:id/create-project. */
export function TemplateGallery({ workspaceId }: { workspaceId: string }) {
  const router = useRouter();
  const [templates, setTemplates] = useState<TemplateItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [creatingId, setCreatingId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    api
      .get<ApiResponse<TemplateItem[]>>('/templates')
      .then(({ data }) => active && setTemplates(data.data ?? []))
      .catch((err) => notify.error(getErrorMessage(err, 'Failed to load templates.')))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, []);

  const createFromTemplate = async (template: TemplateItem) => {
    setCreatingId(template.id);
    try {
      const { data } = await api.post<ApiResponse<{ id: string }>>(`/templates/${template.id}/create-project`, {
        workspaceId,
        name: template.name,
      });
      if (data.data?.id) router.push(`/editor/${data.data.id}`);
    } catch (err) {
      notify.error(getErrorMessage(err, 'Could not create a project from this template.'));
    } finally {
      setCreatingId(null);
    }
  };

  if (!loading && templates.length === 0) return null;

  return (
    <section className="mb-10">
      <div className="flex items-center space-x-2 mb-4">
        <LayoutTemplate className="w-4 h-4 text-purple-400" />
        <h2 className="text-lg font-bold text-white tracking-tight">Start from a template</h2>
      </div>
      {loading ? (
        <Loader2 className="w-5 h-5 animate-spin text-gray-500" />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {templates.map((t) => (
            <div key={t.id} className="rounded-xl border border-gray-800 bg-gray-900/70 overflow-hidden flex flex-col">
              <div className="aspect-video bg-gradient-to-br from-gray-950 to-gray-800 flex items-center justify-center">
                {t.thumbnailUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element -- template thumbnail
                  <img src={resolveMediaUrl(t.thumbnailUrl)} alt={t.name} className="w-full h-full object-cover" />
                ) : (
                  <LayoutTemplate className="w-8 h-8 text-gray-600" />
                )}
              </div>
              <div className="p-3 flex-1 flex flex-col">
                <div className="text-sm font-semibold text-gray-100 truncate">{t.name}</div>
                <div className="text-[11px] text-gray-400 mt-0.5 line-clamp-2 flex-1">
                  {t.description || t.category} • {t.aspectRatio}
                </div>
                <Button
                  size="sm"
                  disabled={creatingId !== null}
                  onClick={() => void createFromTemplate(t)}
                  className="mt-3 bg-purple-600 hover:bg-purple-500 text-white text-xs"
                >
                  {creatingId === t.id ? 'Creating…' : 'Use template'}
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
