'use client';

import React, { Suspense, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { AuthShell, FormMessage } from '../../components/auth/AuthShell';
import { Button } from '../../components/ui/button';
import { api, getErrorMessage } from '../../lib/api';
import { useAuthStore } from '../../stores/auth.store';

type State = { status: 'verifying' } | { status: 'ok' } | { status: 'error'; message: string };

function VerifyEmail() {
  const token = useSearchParams().get('token');
  const markEmailVerified = useAuthStore((s) => s.markEmailVerified);
  const [state, setState] = useState<State>(token ? { status: 'verifying' } : { status: 'error', message: 'This verification link is invalid.' });

  // The token is single-use: make sure the request is sent exactly once (even if effects re-run).
  const requested = useRef(false);
  useEffect(() => {
    if (!token || requested.current) return;
    requested.current = true;
    api
      .post('/auth/verify-email', { token })
      .then(() => {
        markEmailVerified();
        setState({ status: 'ok' });
      })
      .catch((err) => {
        setState({ status: 'error', message: getErrorMessage(err, 'The verification link is invalid or has expired.') });
      });
  }, [token, markEmailVerified]);

  if (state.status === 'verifying') {
    return (
      <div className="flex flex-col items-center space-y-3 py-4 text-gray-400 text-xs">
        <Loader2 className="w-6 h-6 animate-spin text-blue-500" />
        <span>Verifying your email…</span>
      </div>
    );
  }
  return (
    <>
      <FormMessage kind={state.status === 'ok' ? 'success' : 'error'}>
        {state.status === 'ok' ? 'Your email address is verified. Thank you!' : state.message}
      </FormMessage>
      <Link href="/">
        <Button className="w-full bg-blue-600 hover:bg-blue-500 text-white">Continue to AI Video Studio</Button>
      </Link>
    </>
  );
}

export default function VerifyEmailPage() {
  return (
    <AuthShell title="Verify email">
      <Suspense fallback={null}>
        <VerifyEmail />
      </Suspense>
    </AuthShell>
  );
}
