'use client';

import React from 'react';
import { Track } from '@ai-video-studio/video-schema';
import { RemoveTrackCommand } from '@ai-video-studio/timeline-engine';
import { Eye, EyeOff, Lock, Unlock, Volume2, VolumeX, Film, Music, Type, X } from 'lucide-react';
import { TimelineClip } from './TimelineClip';
import { useEditorStore } from '../../stores/editor.store';

interface TimelineTrackProps {
  track: Track;
  zoom: number;
  totalWidth: number;
}

const TRACK_ICONS = {
  video: <Film className="w-3.5 h-3.5 text-blue-400" />,
  audio: <Music className="w-3.5 h-3.5 text-emerald-400" />,
  text: <Type className="w-3.5 h-3.5 text-purple-400" />,
} as const;

export function TimelineTrack({ track, zoom, totalWidth }: TimelineTrackProps) {
  const updateTrack = useEditorStore((s) => s.updateTrack);
  const dispatchCommand = useEditorStore((s) => s.dispatchCommand);

  const toggle = 'text-gray-500 hover:text-white p-1 rounded hover:bg-gray-800';

  return (
    <div
      data-track-id={track.id}
      data-track-type={track.type}
      className={`flex h-11 border-b border-gray-800/80 bg-[#0E1524]/60 relative select-none ${
        track.isVisible ? '' : 'opacity-50'
      }`}
    >
      <div className="w-48 h-full bg-[#131B2D] border-r border-gray-800 flex items-center justify-between px-3 shrink-0 z-20 sticky left-0">
        <div className="flex items-center space-x-2 min-w-0">
          {TRACK_ICONS[track.type]}
          <span className="text-xs font-semibold text-gray-300 truncate">{track.name}</span>
        </div>

        <div className="flex items-center space-x-0.5">
          <button
            onClick={() => updateTrack(track.id, { isVisible: !track.isVisible })}
            className={`${toggle} ${!track.isVisible ? 'text-amber-400' : ''}`}
            title={track.isVisible ? 'Hide track' : 'Show track'}
          >
            {track.isVisible ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
          </button>
          <button
            onClick={() => updateTrack(track.id, { isMuted: !track.isMuted })}
            className={`${toggle} ${track.isMuted ? 'text-red-400' : ''}`}
            title={track.isMuted ? 'Unmute track' : 'Mute track'}
          >
            {track.isMuted ? <VolumeX className="w-3 h-3" /> : <Volume2 className="w-3 h-3" />}
          </button>
          <button
            onClick={() => updateTrack(track.id, { isLocked: !track.isLocked })}
            className={`${toggle} ${track.isLocked ? 'text-blue-400' : ''}`}
            title={track.isLocked ? 'Unlock track' : 'Lock track'}
          >
            {track.isLocked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
          </button>
          {track.clips.length === 0 && (
            <button
              onClick={() => dispatchCommand(new RemoveTrackCommand(track.id))}
              className={`${toggle} hover:text-red-400`}
              title="Remove empty track"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      <div className="relative h-full" style={{ width: `${totalWidth}px` }}>
        {track.clips.map((clip) => (
          <TimelineClip key={clip.id} clip={clip} track={track} zoom={zoom} />
        ))}
      </div>
    </div>
  );
}
