'use client';

import React, { useEffect, useMemo, useRef } from 'react';
import { Scissors, Trash2, Plus } from 'lucide-react';
import { AddTrackCommand } from '@ai-video-studio/timeline-engine';
import type { Track, TrackType } from '@ai-video-studio/video-schema';
import { useEditorStore } from '../../stores/editor.store';
import { TimelineRuler } from './TimelineRuler';
import { TimelinePlayhead } from './TimelinePlayhead';
import { TimelineTrack } from './TimelineTrack';
import { Button } from '../ui/button';
import { uuidv4 } from '../../lib/uuid';
import { getContentDuration } from '../../lib/timeline-utils';

const TRACK_HEADER_WIDTH = 192; // w-48
const MIN_RULER_SECONDS = 30;
const RULER_PADDING_SECONDS = 10;

const ADD_TRACK_BUTTONS: { type: TrackType; label: string; color: string }[] = [
  { type: 'video', label: 'Video Track', color: 'text-blue-400' },
  { type: 'audio', label: 'Audio Track', color: 'text-emerald-400' },
  { type: 'text', label: 'Text Track', color: 'text-purple-400' },
];

export function Timeline() {
  const timeline = useEditorStore((s) => s.timeline);
  const currentTime = useEditorStore((s) => s.currentTime);
  const isPlaying = useEditorStore((s) => s.isPlaying);
  const zoom = useEditorStore((s) => s.zoom);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);
  const setCurrentTime = useEditorStore((s) => s.setCurrentTime);
  const splitClipAtPlayhead = useEditorStore((s) => s.splitClipAtPlayhead);
  const deleteSelectedClip = useEditorStore((s) => s.deleteSelectedClip);
  const dispatchCommand = useEditorStore((s) => s.dispatchCommand);
  const selectClip = useEditorStore((s) => s.selectClip);

  const scrollRef = useRef<HTMLDivElement>(null);

  const contentDuration = useMemo(() => (timeline ? getContentDuration(timeline) : 0), [timeline]);
  const rulerDuration = Math.max(MIN_RULER_SECONDS, contentDuration + RULER_PADDING_SECONDS);
  const totalTrackWidth = Math.max(rulerDuration * zoom, 1200);

  // keep the playhead in view while playing
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !isPlaying) return;
    const x = currentTime * zoom + TRACK_HEADER_WIDTH;
    const visibleStart = el.scrollLeft + TRACK_HEADER_WIDTH;
    const visibleEnd = el.scrollLeft + el.clientWidth;
    if (x > visibleEnd - 40 || x < visibleStart) el.scrollLeft = Math.max(0, x - el.clientWidth / 2);
  }, [currentTime, isPlaying, zoom]);

  if (!timeline) return null;
  const fps = timeline.fps || 30;

  const handleAddTrack = (type: TrackType) => {
    const count = timeline.tracks.filter((t) => t.type === type).length + 1;
    const track: Track = {
      id: uuidv4(),
      type,
      name: `${type.charAt(0).toUpperCase()}${type.slice(1)} ${count}`,
      index: timeline.tracks.length,
      isLocked: false,
      isMuted: false,
      isVisible: true,
      clips: [],
    };
    dispatchCommand(new AddTrackCommand(track));
  };

  return (
    <div className="h-64 border-t border-gray-800 bg-[#0B0F17] flex flex-col select-none z-20">
      <div className="h-9 border-b border-gray-800 bg-gray-950 px-4 flex items-center justify-between">
        <div className="flex items-center space-x-2">
          <Button
            onClick={splitClipAtPlayhead}
            variant="editor"
            size="sm"
            title="Split clip at playhead (S)"
            className="h-7 text-xs px-2.5 flex items-center space-x-1"
          >
            <Scissors className="w-3.5 h-3.5 text-blue-400" />
            <span className="hidden sm:inline">Split (S)</span>
          </Button>

          <Button
            onClick={deleteSelectedClip}
            disabled={!selectedClipId}
            variant="editor"
            size="sm"
            title="Delete selected clip (Delete)"
            className="h-7 text-xs px-2.5 flex items-center space-x-1 disabled:opacity-40"
          >
            <Trash2 className="w-3.5 h-3.5 text-red-400" />
            <span className="hidden sm:inline">Delete</span>
          </Button>

          <div className="h-4 w-px bg-gray-800 mx-1" />

          {ADD_TRACK_BUTTONS.map(({ type, label, color }) => (
            <Button
              key={type}
              onClick={() => handleAddTrack(type)}
              variant="editor"
              size="sm"
              className="h-7 text-[11px] px-2 text-gray-300"
            >
              <Plus className={`w-3 h-3 mr-1 ${color}`} />
              {label}
            </Button>
          ))}
        </div>

        <div className="text-[11px] font-mono text-gray-400">
          Duration: <span className="text-white font-semibold">{contentDuration.toFixed(2)}s</span>
        </div>
      </div>

      <div ref={scrollRef} className="flex-1 overflow-auto" onMouseDown={() => selectClip(null)}>
        <div className="flex flex-col min-w-max">
          <div className="flex sticky top-0 z-30">
            <div className="w-48 h-7 bg-[#131B2D] border-r border-b border-gray-800 shrink-0 flex items-center px-3 sticky left-0 z-40">
              <span className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">Tracks</span>
            </div>
            <TimelineRuler
              duration={rulerDuration}
              zoom={zoom}
              fps={fps}
              onSeek={(time) => setCurrentTime(time, true)}
            />
          </div>

          <div id="timeline-tracks-canvas" className="relative flex-1">
            <div
              id="timeline-playhead-lane"
              className="absolute top-0 bottom-0 left-48 right-0 pointer-events-none z-[15]"
            >
              <TimelinePlayhead currentTime={currentTime} zoom={zoom} onSeek={(time) => setCurrentTime(time, true)} />
            </div>

            {timeline.tracks.map((track) => (
              <TimelineTrack key={track.id} track={track} zoom={zoom} totalWidth={totalTrackWidth} />
            ))}

            {timeline.tracks.length === 0 && (
              <div className="p-6 text-xs text-gray-500">Add a video, audio or text track to start editing.</div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
