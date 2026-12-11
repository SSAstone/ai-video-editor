'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { AuthShell, FormMessage } from './AuthShell';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { useAuthStore } from '../../stores/auth.store';
import { getErrorMessage } from '../../lib/api';
import { validateEmail, validatePassword } from '../../lib/validation';

type Mode = 'login' | 'register';

export function AuthPortal() {
  const login = useAuthStore((s) => s.login);
  const register = useAuthStore((s) => s.register);

  const [mode, setMode] = useState<Mode>('login');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const validate = (): string | null => {
    const emailError = validateEmail(email);
    if (emailError) return emailError;
    if (mode === 'register') {
      if (!fullName.trim()) return 'Please enter your name.';
      return validatePassword(password);
    }
    return password ? null : 'Please enter your password.';
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const problem = validate();
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      if (mode === 'login') await login(email.trim(), password);
      else await register(fullName.trim(), email.trim(), password);
    } catch (err) {
      setError(getErrorMessage(err, 'Authentication failed. Please check your details.'));
    } finally {
      setSubmitting(false);
    }
  };

  const switchMode = (next: Mode) => {
    setMode(next);
    setError(null);
  };

  return (
    <AuthShell subtitle="CapCut-style multi-track timeline video editor with local-first rendering & AI automation.">
      <div className="flex rounded-lg bg-gray-800/80 p-1 mb-5">
        {(['login', 'register'] as const).map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => switchMode(m)}
            className={`flex-1 py-1.5 text-xs font-semibold rounded-md transition-all ${
              mode === m ? 'bg-blue-600 text-white shadow' : 'text-gray-400 hover:text-white'
            }`}
          >
            {m === 'login' ? 'Sign In' : 'Create Account'}
          </button>
        ))}
      </div>

      {error && <FormMessage kind="error">{error}</FormMessage>}

      <form onSubmit={handleSubmit} className="space-y-3.5" noValidate>
        {mode === 'register' && (
          <div>
            <label htmlFor="fullName" className="text-xs text-gray-300 font-medium block mb-1">
              Full Name
            </label>
            <Input id="fullName" value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Alex Studio" autoComplete="name" required />
          </div>
        )}

        <div>
          <label htmlFor="email" className="text-xs text-gray-300 font-medium block mb-1">
            Email
          </label>
          <Input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" autoComplete="email" required />
        </div>

        <div>
          <div className="flex items-center justify-between mb-1">
            <label htmlFor="password" className="text-xs text-gray-300 font-medium">
              Password
            </label>
            {mode === 'login' && (
              <Link href="/forgot-password" className="text-[11px] text-blue-400 hover:underline">
                Forgot password?
              </Link>
            )}
          </div>
          <Input
            id="password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••••"
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            required
          />
          {mode === 'register' && (
            <p className="text-[11px] text-gray-500 mt-1">At least 8 characters, with a letter and a number.</p>
          )}
        </div>

        <Button type="submit" disabled={submitting} className="w-full bg-blue-600 hover:bg-blue-500 text-white mt-2">
          {submitting ? 'Please wait…' : mode === 'login' ? 'Sign In to Studio' : 'Create Account'}
        </Button>
      </form>

      <div className="mt-5 pt-4 border-t border-gray-800 text-center">
        <span className="text-[11px] text-gray-500">Local-first video processing • No cloud account required</span>
      </div>
    </AuthShell>
  );
}
