'use client';

import React from 'react';
import { Music } from 'lucide-react';
import { MediaType } from '@ai-video-studio/shared-types';
import { useEditorStore } from '../../../stores/editor.store';
import { useMediaLibrary } from '../../../hooks/useMediaLibrary';
import { MediaAssetRow } from './MediaAssetRow';

/** Audio from the user's own library (uploaded tracks / narration). Upload new files in the Media tab. */
export function AudioTab() {
  const { items, remove } = useMediaLibrary();
  const addMediaClip = useEditorStore((s) => s.addMediaClip);
  const setActiveSidebarTab = useEditorStore((s) => s.setActiveSidebarTab);
  const audio = items.filter((m) => m.type === MediaType.AUDIO);

  return (
    <div className="h-full flex flex-col p-3 space-y-3 overflow-y-auto">
      <div className="text-xs font-semibold text-gray-300 flex items-center space-x-1.5">
        <Music className="w-4 h-4 text-emerald-400" />
        <span>Audio Library</span>
      </div>

      {audio.length === 0 ? (
        <div className="text-[11px] text-gray-400 bg-gray-900/70 border border-gray-800 rounded-lg p-3 leading-relaxed">
          You have no audio files yet. Upload an MP3, WAV or AAC file in the{' '}
          <button className="text-blue-400 hover:underline" onClick={() => setActiveSidebarTab('media')}>
            Media tab
          </button>{' '}
          and it will appear here.
        </div>
      ) : (
        <div className="space-y-2">
          {audio.map((asset) => (
            <MediaAssetRow
              key={asset.id}
              asset={asset}
              accent="emerald"
              onAdd={addMediaClip}
              onRemove={(a) => {
                if (window.confirm(`Delete "${a.name}" from your library?`)) void remove(a.id);
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}
