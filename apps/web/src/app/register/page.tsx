'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { z } from 'zod';
import { AuthUser } from '@worksphere/shared';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth';

const RegisterSchema = z.object({
  organizationName: z.string().min(2, 'Organization name is required'),
  fullName: z.string().min(2, 'Full name is required'),
  email: z.string().email('Enter a valid email address'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
});

export default function RegisterPage() {
  const router = useRouter();
  const { setSession } = useAuth();
  const [form, setForm] = useState({ organizationName: '', fullName: '', email: '', password: '' });
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const parsed = RegisterSchema.safeParse(form);
    if (!parsed.success) {
      setError(parsed.error.issues[0].message);
      return;
    }
    setSubmitting(true);
    try {
      const data = await apiFetch<{ user: AuthUser; accessToken: string; refreshToken: string }>('/auth/register', {
        method: 'POST',
        body: JSON.stringify(parsed.data),
      });
      setSession(data.user, data.accessToken, data.refreshToken);
      router.push('/dashboard');
    } catch (err) {
      setError((err as Error).message || 'Registration failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-950 p-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900/90 p-8 shadow-2xl">
        <h1 className="text-xl font-bold text-slate-100">Create Organization Workspace</h1>
        <p className="mt-1 text-xs text-slate-400">Spin up a new isolated tenant in WorkSphere</p>
        <form onSubmit={onSubmit} noValidate className="mt-6 space-y-4">
          {[
            { id: 'organizationName', label: 'Organization name', type: 'text', placeholder: 'e.g. Horizon Labs' },
            { id: 'fullName', label: 'Your full name', type: 'text', placeholder: 'Jane Doe' },
            { id: 'email', label: 'Work email', type: 'email', placeholder: 'jane@horizon.dev' },
            { id: 'password', label: 'Password (min 8 chars)', type: 'password', placeholder: '••••••••' },
          ].map((f) => (
            <div key={f.id}>
              <label htmlFor={f.id} className="mb-1 block text-xs font-medium text-slate-300">{f.label}</label>
              <input
                id={f.id}
                type={f.type}
                placeholder={f.placeholder}
                value={form[f.id as keyof typeof form]}
                onChange={(e) => setForm((prev) => ({ ...prev, [f.id]: e.target.value }))}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
              />
            </div>
          ))}
          {error && <div role="alert" className="rounded-lg border border-rose-500/40 bg-rose-950/30 p-3 text-xs text-rose-200">{error}</div>}
          <button type="submit" disabled={submitting} className="w-full rounded-lg bg-indigo-600 py-2.5 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-60">
            {submitting ? 'Creating workspace…' : 'Create Workspace'}
          </button>
        </form>
        <p className="mt-4 text-center text-xs text-slate-400">
          Already have an account? <Link href="/login" className="text-indigo-400 hover:underline">Sign in</Link>
        </p>
      </div>
    </main>
  );
}
