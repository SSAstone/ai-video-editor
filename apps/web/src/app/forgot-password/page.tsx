'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { AuthShell, FormMessage } from '../../components/auth/AuthShell';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { api, getErrorMessage } from '../../lib/api';
import { validateEmail } from '../../lib/validation';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const problem = validateEmail(email);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      await api.post('/auth/forgot-password', { email: email.trim() });
      setSent(true);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShell title="Forgot password" subtitle="Enter your email and we will send you a link to reset it.">
      {sent ? (
        <FormMessage kind="success">If an account exists for that address, a reset link is on its way.</FormMessage>
      ) : (
        <>
          {error && <FormMessage kind="error">{error}</FormMessage>}
          <form onSubmit={handleSubmit} className="space-y-3.5" noValidate>
            <div>
              <label htmlFor="email" className="text-xs text-gray-300 font-medium block mb-1">
                Email
              </label>
              <Input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />
            </div>
            <Button type="submit" disabled={submitting} className="w-full bg-blue-600 hover:bg-blue-500 text-white">
              {submitting ? 'Sending…' : 'Send reset link'}
            </Button>
          </form>
        </>
      )}
      <div className="mt-5 text-center">
        <Link href="/" className="text-xs text-blue-400 hover:underline">
          Back to sign in
        </Link>
      </div>
    </AuthShell>
  );
}
