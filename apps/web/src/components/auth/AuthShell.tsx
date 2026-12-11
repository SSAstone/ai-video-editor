import React from 'react';
import Link from 'next/link';
import { Film } from 'lucide-react';

interface AuthShellProps {
  title?: string;
  subtitle?: string;
  children: React.ReactNode;
}

/** Centered glass card used by every unauthenticated screen. */
export function AuthShell({ title = 'AI Video Studio', subtitle, children }: AuthShellProps) {
  return (
    <div className="min-h-screen bg-[#070A0F] flex flex-col items-center justify-center p-4 relative overflow-hidden">
      <div className="absolute top-1/4 left-1/2 -translate-x-1/2 w-[600px] h-[300px] bg-blue-600/15 rounded-full blur-[120px] pointer-events-none" />
      <div className="absolute bottom-10 right-10 w-96 h-96 bg-purple-600/10 rounded-full blur-[100px] pointer-events-none" />

      <div className="w-full max-w-md bg-gray-900/90 border border-gray-800 rounded-2xl p-8 shadow-2xl relative z-10 backdrop-blur-xl">
        <div className="flex flex-col items-center text-center mb-6">
          <Link
            href="/"
            className="w-12 h-12 rounded-xl bg-gradient-to-tr from-blue-600 to-indigo-500 flex items-center justify-center shadow-lg shadow-blue-500/30 mb-3"
          >
            <Film className="w-6 h-6 text-white" />
          </Link>
          <h1 className="text-2xl font-bold text-white tracking-tight">{title}</h1>
          {subtitle && <p className="text-xs text-gray-400 mt-1 max-w-xs">{subtitle}</p>}
        </div>
        {children}
      </div>
    </div>
  );
}

export function FormMessage({ kind, children }: { kind: 'error' | 'success'; children: React.ReactNode }) {
  const styles =
    kind === 'error'
      ? 'bg-red-500/10 border-red-500/30 text-red-400'
      : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300';
  return <div className={`mb-4 p-2.5 rounded-lg border text-xs text-center ${styles}`}>{children}</div>;
}
