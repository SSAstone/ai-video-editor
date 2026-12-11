'use client';

import React from 'react';
import { X } from 'lucide-react';
import { useNoticeStore } from '../../stores/notice.store';

const KIND_STYLES = {
  info: 'border-blue-500/40 bg-blue-950/90 text-blue-100',
  success: 'border-emerald-500/40 bg-emerald-950/90 text-emerald-100',
  error: 'border-red-500/40 bg-red-950/90 text-red-100',
} as const;

export function Toaster() {
  const notices = useNoticeStore((s) => s.notices);
  const dismiss = useNoticeStore((s) => s.dismiss);

  return (
    <div className="fixed bottom-4 right-4 z-[100] flex flex-col space-y-2 max-w-sm" role="status" aria-live="polite">
      {notices.map((n) => (
        <div
          key={n.id}
          className={`flex items-start justify-between gap-3 rounded-lg border px-3 py-2 text-xs shadow-xl backdrop-blur ${KIND_STYLES[n.kind]}`}
        >
          <span className="leading-relaxed">{n.message}</span>
          <button onClick={() => dismiss(n.id)} className="opacity-70 hover:opacity-100" aria-label="Dismiss">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}
