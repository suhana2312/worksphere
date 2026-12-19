'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AppShell } from '@/components/AppShell';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { hasPermission } from '@worksphere/shared';

export default function WorkflowsPage() {
  const { accessToken, user } = useAuth();
  const qc = useQueryClient();
  const canManageJobs = user ? hasPermission(user.role, 'job:manage') : false;

  const rules = useQuery({
    queryKey: ['workflows'],
    enabled: Boolean(accessToken),
    queryFn: () =>
      apiFetch<Array<{ id: string; name: string; trigger_event: string; action_type: string; is_active: boolean }>>(
        '/workflows',
        { token: accessToken }
      ),
  });

  const dlq = useQuery({
    queryKey: ['dlq'],
    enabled: Boolean(accessToken) && canManageJobs,
    queryFn: () =>
      apiFetch<Array<{ id: string; job_type: string; error_message: string; attempts: number; status: string }>>(
        '/jobs/dead-letter',
        { token: accessToken }
      ),
  });

  const retryJob = useMutation({
    mutationFn: (id: string) => apiFetch(`/jobs/dead-letter/${id}/retry`, { method: 'POST', token: accessToken }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['dlq'] }),
  });

  return (
    <AppShell title="Workflow Automation & DLQ">
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
        <h2 className="text-sm font-semibold text-slate-200">Active Automation Rules</h2>
        <div className="mt-4 space-y-3">
          {(rules.data ?? []).map((r) => (
            <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/60 p-4">
              <div>
                <p className="text-sm font-medium text-slate-200">{r.name}</p>
                <p className="mt-1 text-xs text-slate-400">
                  Trigger: <span className="font-mono text-indigo-300">{r.trigger_event}</span> → Action:{' '}
                  <span className="font-mono text-emerald-300">{r.action_type}</span>
                </p>
              </div>
              <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold uppercase ${r.is_active ? 'bg-emerald-500/20 text-emerald-300' : 'bg-slate-800 text-slate-400'}`}>
                {r.is_active ? 'Active' : 'Paused'}
              </span>
            </div>
          ))}
          {(rules.data ?? []).length === 0 && <p className="text-xs text-slate-500">No workflow rules configured yet.</p>}
        </div>
      </section>

      {canManageJobs && (
        <section className="mt-6 rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
          <h2 className="text-sm font-semibold text-slate-200">Dead-Letter Queue (Failed Jobs Recovery)</h2>
          <div className="mt-4 space-y-2.5">
            {(dlq.data ?? []).map((j) => (
              <div key={j.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/30 bg-rose-950/20 p-3.5 text-xs">
                <div>
                  <p className="font-mono font-semibold text-rose-200">{j.job_type}</p>
                  <p className="mt-0.5 text-slate-400">{j.error_message} (attempts: {j.attempts})</p>
                </div>
                {j.status === 'dead' && (
                  <button
                    type="button"
                    onClick={() => retryJob.mutate(j.id)}
                    className="rounded-lg bg-indigo-600 px-3 py-1.5 font-medium text-white hover:bg-indigo-500"
                  >
                    Retry Job
                  </button>
                )}
              </div>
            ))}
            {(dlq.data ?? []).length === 0 && (
              <p className="text-xs text-emerald-400">Dead-letter queue is clean — zero failed jobs.</p>
            )}
          </div>
        </section>
      )}
    </AppShell>
  );
}
