'use client';

import React, { useState } from 'react';
import { MailWarning } from 'lucide-react';
import { useAuthStore } from '../../stores/auth.store';
import { api, getErrorMessage } from '../../lib/api';
import { notify } from '../../stores/notice.store';

export function VerifyEmailBanner() {
  const user = useAuthStore((s) => s.user);
  const [sending, setSending] = useState(false);
  if (!user || user.isEmailVerified) return null;

  const resend = async () => {
    setSending(true);
    try {
      await api.post('/auth/resend-verification', { email: user.email });
      notify.success('Verification email sent. Check your inbox.');
    } catch (err) {
      notify.error(getErrorMessage(err));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="mb-6 flex items-center justify-between rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
      <span className="flex items-center space-x-2">
        <MailWarning className="w-4 h-4 text-amber-400" />
        <span>Please verify your email address ({user.email}).</span>
      </span>
      <button onClick={() => void resend()} disabled={sending} className="font-semibold text-amber-300 hover:underline disabled:opacity-50">
        {sending ? 'Sending…' : 'Resend email'}
      </button>
    </div>
  );
}
