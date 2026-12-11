'use client';

import React from 'react';
import { Film, Music, Image as ImageIcon, Plus, Trash2, Loader2, AlertCircle } from 'lucide-react';
import { MediaAssetDto, MediaStatus, MediaType } from '@ai-video-studio/shared-types';
import { Button } from '../../ui/button';
import { resolveMediaUrl } from '../../../lib/media';
import { assetClipDuration } from '../../../lib/clip-factory';

interface MediaAssetRowProps {
  asset: MediaAssetDto;
  accent?: 'blue' | 'emerald';
  onAdd: (asset: MediaAssetDto) => void;
  onRemove: (asset: MediaAssetDto) => void;
}

function formatSize(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function MediaAssetRow({ asset, accent = 'blue', onAdd, onRemove }: MediaAssetRowProps) {
  const isReady = asset.status === MediaStatus.READY;
  const isFailed = asset.status === MediaStatus.FAILED;
  const duration = assetClipDuration(asset);
  const canAdd = isReady && duration !== null;
  const hover = accent === 'emerald' ? 'hover:border-emerald-500/50' : 'hover:border-blue-500/50';

  return (
    <div className={`group relative flex items-center p-2 rounded-lg bg-gray-900/80 border border-gray-800/80 ${hover} hover:bg-gray-800/60 transition-all`}>
      <div className="w-12 h-10 rounded bg-gray-950 flex items-center justify-center overflow-hidden shrink-0 mr-2.5 border border-gray-800">
        {asset.thumbnailUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- user media served by the API
          <img src={resolveMediaUrl(asset.thumbnailUrl)} alt={asset.name} className="w-full h-full object-cover" />
        ) : asset.type === MediaType.VIDEO ? (
          <Film className="w-5 h-5 text-blue-400" />
        ) : asset.type === MediaType.AUDIO ? (
          <Music className="w-5 h-5 text-emerald-400" />
        ) : (
          <ImageIcon className="w-5 h-5 text-purple-400" />
        )}
      </div>

      <div className="min-w-0 flex-1">
        <span className="text-xs font-medium text-gray-200 block truncate" title={asset.name}>
          {asset.name}
        </span>
        <span className="text-[10px] text-gray-400 font-mono flex items-center gap-1">
          {!isReady && !isFailed && (
            <>
              <Loader2 className="w-3 h-3 animate-spin" /> Processing…
            </>
          )}
          {isFailed && (
            <span className="text-red-400 flex items-center gap-1">
              <AlertCircle className="w-3 h-3" /> Processing failed
            </span>
          )}
          {isReady && (
            <>
              {asset.type !== MediaType.IMAGE && duration !== null ? `${duration.toFixed(1)}s • ` : ''}
              {formatSize(asset.sizeBytes)}
            </>
          )}
        </span>
      </div>

      <div className="flex items-center space-x-1 shrink-0 opacity-0 group-hover:opacity-100 transition-opacity">
        <Button
          onClick={() => onAdd(asset)}
          disabled={!canAdd}
          size="iconSm"
          className="bg-blue-600 hover:bg-blue-500 text-white rounded-md shadow disabled:opacity-40"
          title={canAdd ? 'Add to timeline' : 'Not ready yet'}
        >
          <Plus className="w-3.5 h-3.5" />
        </Button>
        <Button
          onClick={() => onRemove(asset)}
          size="iconSm"
          variant="ghost"
          className="text-gray-500 hover:text-red-400"
          title="Delete from library"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </Button>
      </div>
    </div>
  );
}
