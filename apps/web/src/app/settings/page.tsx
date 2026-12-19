'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { hasPermission } from '@worksphere/shared';
import { AppShell } from '@/components/AppShell';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth';

export default function SettingsPage() {
  const { accessToken, user } = useAuth();
  const qc = useQueryClient();
  const canManageOrg = user ? hasPermission(user.role, 'org:manage') : false;
  const canBilling = user ? hasPermission(user.role, 'billing:manage') : false;

  const org = useQuery({
    queryKey: ['current-org'],
    enabled: Boolean(accessToken),
    queryFn: () => apiFetch<{ id: string; name: string; slug: string; plan: string; ai_enabled: boolean }>('/orgs/current', { token: accessToken }),
  });

  const toggleAi = useMutation({
    mutationFn: (aiEnabled: boolean) =>
      apiFetch('/orgs/current', { method: 'PATCH', token: accessToken, body: JSON.stringify({ aiEnabled }) }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['current-org'] }),
  });

  const setPlan = useMutation({
    mutationFn: (plan: 'free' | 'pro' | 'enterprise') =>
      apiFetch('/billing/plan', { method: 'POST', token: accessToken, body: JSON.stringify({ plan }) }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['current-org'] }),
  });

  return (
    <AppShell title="Workspace Settings">
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
          <h2 className="text-sm font-semibold text-slate-200">AI Feature Flag (Graceful Degradation)</h2>
          <p className="mt-1 text-xs text-slate-400">
            Disabling AI turns off assistant queries immediately while keeping 100% of core project management features working.
          </p>
          <div className="mt-4 flex items-center justify-between">
            <span className="text-xs font-medium text-slate-200">
              Status: <strong className={org.data?.ai_enabled ? 'text-emerald-400' : 'text-amber-400'}>{org.data?.ai_enabled ? 'Enabled' : 'Disabled'}</strong>
            </span>
            {canManageOrg && org.data && (
              <button
                type="button"
                onClick={() => toggleAi.mutate(!org.data!.ai_enabled)}
                className="rounded-lg border border-slate-700 px-3.5 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800"
              >
                {org.data.ai_enabled ? 'Disable AI' : 'Enable AI'}
              </button>
            )}
          </div>
        </section>

        <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
          <h2 className="text-sm font-semibold text-slate-200">Sandbox Subscription Plan</h2>
          <p className="mt-1 text-xs text-slate-400">
            Current plan: <strong className="uppercase text-indigo-300">{org.data?.plan ?? '—'}</strong> (sandbox only — no real cards charged).
          </p>
          {canBilling && (
            <div className="mt-4 flex gap-2">
              {(['free', 'pro', 'enterprise'] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPlan.mutate(p)}
                  className={`rounded-lg px-3.5 py-2 text-xs font-semibold uppercase ${
                    org.data?.plan === p ? 'bg-indigo-600 text-white' : 'border border-slate-700 text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  {p}
                </button>
              ))}
            </div>
          )}
        </section>
      </div>
    </AppShell>
  );
}
