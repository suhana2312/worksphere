'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { apiFetch } from '@/lib/api';

export default function AcceptInvitePage() {
  const params = useParams<{ token: string }>();
  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [status, setStatus] = useState<'idle' | 'ok' | 'error'>('idle');
  const [message, setMessage] = useState('');

  const handleAccept = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatus('idle');
    try {
      await apiFetch('/orgs/invitations/accept', {
        method: 'POST',
        body: JSON.stringify({ token: params.token, fullName, password }),
      });
      setStatus('ok');
      setMessage('Invitation accepted! You can now sign in with your invited email and password.');
    } catch (err) {
      setStatus('error');
      setMessage((err as Error).message || 'Invitation is invalid or expired.');
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-950 p-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-8 shadow-2xl">
        <h1 className="text-xl font-bold text-slate-100">Accept Workspace Invitation</h1>
        <p className="mt-1 text-xs text-slate-400">Set your name and password to join this organization.</p>
        {status === 'ok' ? (
          <div className="mt-6 space-y-4">
            <div className="rounded-lg border border-emerald-500/40 bg-emerald-950/30 p-3 text-xs text-emerald-200">{message}</div>
            <Link href="/login" className="block w-full rounded-lg bg-indigo-600 py-2.5 text-center text-sm font-semibold text-white hover:bg-indigo-500">
              Go to Sign in
            </Link>
          </div>
        ) : (
          <form onSubmit={handleAccept} className="mt-6 space-y-4">
            <div>
              <label htmlFor="fullName" className="mb-1 block text-xs text-slate-300">Full name</label>
              <input id="fullName" required value={fullName} onChange={(e) => setFullName(e.target.value)} className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100" />
            </div>
            <div>
              <label htmlFor="password" className="mb-1 block text-xs text-slate-300">Password (min 8 chars)</label>
              <input id="password" type="password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100" />
            </div>
            {status === 'error' && <div className="rounded-lg border border-rose-500/40 bg-rose-950/30 p-3 text-xs text-rose-200">{message}</div>}
            <button type="submit" className="w-full rounded-lg bg-indigo-600 py-2.5 text-sm font-semibold text-white hover:bg-indigo-500">
              Accept & Join
            </button>
          </form>
        )}
      </div>
    </main>
  );
}
