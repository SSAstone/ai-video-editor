'use client';

import React, { useRef, useState } from 'react';
import { Upload, Search, Loader2 } from 'lucide-react';
import { ALLOWED_UPLOADS, MediaAssetDto, MediaType } from '@ai-video-studio/shared-types';
import { Input } from '../../ui/input';
import { useEditorStore } from '../../../stores/editor.store';
import { useMediaLibrary } from '../../../hooks/useMediaLibrary';
import { MediaAssetRow } from './MediaAssetRow';

const FILTERS = ['ALL', MediaType.VIDEO, MediaType.AUDIO, MediaType.IMAGE] as const;
const ACCEPT = Object.keys(ALLOWED_UPLOADS)
  .map((ext) => `.${ext}`)
  .join(',');

export function MediaTab() {
  const { items, isLoading, uploading, upload, remove } = useMediaLibrary();
  const addMediaClip = useEditorStore((s) => s.addMediaClip);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('ALL');
  const [search, setSearch] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const visible = items.filter(
    (m) => (filter === 'ALL' || m.type === filter) && (!search || m.name.toLowerCase().includes(search.toLowerCase()))
  );

  const handleFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length > 0) await upload(files);
  };

  const handleRemove = (asset: MediaAssetDto) => {
    if (window.confirm(`Delete "${asset.name}" from your library? Clips using it will stop working.`)) {
      void remove(asset.id);
    }
  };

  return (
    <div className="h-full flex flex-col p-3 space-y-3">
      <input ref={fileInputRef} type="file" multiple accept={ACCEPT} onChange={handleFiles} className="hidden" />

      <button
        type="button"
        onClick={() => fileInputRef.current?.click()}
        className="border-2 border-dashed border-gray-700/80 hover:border-blue-500/80 bg-gray-900/60 hover:bg-gray-800/40 rounded-xl p-4 text-center transition-all flex flex-col items-center justify-center space-y-2 group"
      >
        <div className="w-9 h-9 rounded-full bg-gray-800 group-hover:bg-blue-600/20 text-gray-400 group-hover:text-blue-400 flex items-center justify-center transition-colors">
          <Upload className="w-4 h-4" />
        </div>
        <div>
          <span className="text-xs font-semibold text-gray-200 block">Upload media</span>
          <span className="text-[10px] text-gray-500">MP4, MOV, WEBM, MP3, WAV, AAC, PNG, JPG</span>
        </div>
      </button>

      {uploading.map((u) => (
        <div key={u.id} className="rounded-lg bg-gray-900 border border-gray-800 p-2 text-[11px] text-gray-300">
          <div className="flex justify-between mb-1">
            <span className="truncate pr-2">{u.name}</span>
            <span className="font-mono text-blue-400">{u.progress}%</span>
          </div>
          <div className="h-1 bg-gray-800 rounded-full overflow-hidden">
            <div className="h-1 bg-blue-500 transition-all" style={{ width: `${u.progress}%` }} />
          </div>
        </div>
      ))}

      <div className="flex items-center space-x-1 bg-gray-900 p-1 rounded-lg border border-gray-800">
        {FILTERS.map((tab) => (
          <button
            key={tab}
            onClick={() => setFilter(tab)}
            className={`flex-1 text-[11px] font-semibold py-1 rounded transition-colors ${
              filter === tab ? 'bg-blue-600 text-white shadow-sm' : 'text-gray-400 hover:text-gray-200'
            }`}
          >
            {tab}
          </button>
        ))}
      </div>

      <div className="relative">
        <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-500" />
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Filter assets..."
          className="h-7 text-xs pl-8 bg-gray-900/90 border-gray-800"
        />
      </div>

      <div className="flex-1 overflow-y-auto space-y-2 pr-1">
        {visible.map((asset) => (
          <MediaAssetRow key={asset.id} asset={asset} onAdd={addMediaClip} onRemove={handleRemove} />
        ))}

        {isLoading && items.length === 0 && (
          <div className="flex justify-center py-8 text-gray-500">
            <Loader2 className="w-4 h-4 animate-spin" />
          </div>
        )}
        {!isLoading && visible.length === 0 && uploading.length === 0 && (
          <div className="text-center py-8 text-gray-500 text-xs">
            No media found. Upload videos, images or audio to start editing.
          </div>
        )}
      </div>
    </div>
  );
}
