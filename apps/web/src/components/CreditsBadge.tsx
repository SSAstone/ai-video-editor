'use client';

import React, { useEffect } from 'react';
import { Coins } from 'lucide-react';
import { useAuthStore } from '../stores/auth.store';
import { useBillingStore } from '../stores/billing.store';

/** Live credit balance of the active workspace (refreshes on focus). */
export function CreditsBadge() {
  const workspaceId = useAuthStore((s) => s.workspace?.id);
  const balance = useBillingStore((s) => s.balance);
  const error = useBillingStore((s) => s.error);
  const refresh = useBillingStore((s) => s.refresh);

  useEffect(() => {
    if (!workspaceId) return;
    void refresh(workspaceId);
    const onFocus = () => void refresh(workspaceId);
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [workspaceId, refresh]);

  return (
    <div
      className="flex items-center space-x-1.5 bg-amber-500/10 border border-amber-500/30 px-2.5 py-1 rounded-md text-xs font-medium text-amber-400"
      title={error ?? 'Render credits'}
    >
      <Coins className="w-3.5 h-3.5" />
      <span>{balance === null ? (error ? '—' : '…') : `${balance} Credits`}</span>
    </div>
  );
}
