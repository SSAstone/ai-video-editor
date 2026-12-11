'use client';

import React, { Suspense, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { AuthShell, FormMessage } from '../../components/auth/AuthShell';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { api, getErrorMessage } from '../../lib/api';
import { validatePassword } from '../../lib/validation';

function ResetPasswordForm() {
  const token = useSearchParams().get('token');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  if (!token) {
    return <FormMessage kind="error">This reset link is invalid. Please request a new one.</FormMessage>;
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const problem = validatePassword(password) ?? (password !== confirm ? 'Passwords do not match.' : null);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      await api.post('/auth/reset-password', { token, newPassword: password });
      setDone(true);
    } catch (err) {
      setError(getErrorMessage(err, 'The reset link is invalid or has expired.'));
    } finally {
      setSubmitting(false);
    }
  };

  if (done) {
    return (
      <>
        <FormMessage kind="success">Your password was updated. Please sign in with your new password.</FormMessage>
        <Link href="/">
          <Button className="w-full bg-blue-600 hover:bg-blue-500 text-white">Go to sign in</Button>
        </Link>
      </>
    );
  }

  return (
    <>
      {error && <FormMessage kind="error">{error}</FormMessage>}
      <form onSubmit={handleSubmit} className="space-y-3.5" noValidate>
        <div>
          <label htmlFor="password" className="text-xs text-gray-300 font-medium block mb-1">
            New password
          </label>
          <Input id="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" required />
          <p className="text-[11px] text-gray-500 mt-1">At least 8 characters, with a letter and a number.</p>
        </div>
        <div>
          <label htmlFor="confirm" className="text-xs text-gray-300 font-medium block mb-1">
            Confirm password
          </label>
          <Input id="confirm" type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" required />
        </div>
        <Button type="submit" disabled={submitting} className="w-full bg-blue-600 hover:bg-blue-500 text-white">
          {submitting ? 'Updating…' : 'Update password'}
        </Button>
      </form>
    </>
  );
}

export default function ResetPasswordPage() {
  return (
    <AuthShell title="Reset password" subtitle="Choose a new password for your account.">
      <Suspense fallback={null}>
        <ResetPasswordForm />
      </Suspense>
    </AuthShell>
  );
}
