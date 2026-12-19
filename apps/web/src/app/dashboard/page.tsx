'use client';

import { useQuery } from '@tanstack/react-query';
import { AppShell } from '@/components/AppShell';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth';

interface AnalyticsOverview {
  source: string;
  summary: {
    total_tasks: number;
    completed_tasks: number;
    blocked_tasks: number;
    overdue_tasks: number;
    avg_cycle_hours: string | number;
    health_score?: number;
  };
  workload: Array<{
    full_name: string;
    assigned_tasks: number;
    completed_tasks: number;
    blocked_tasks: number;
  }>;
}

export default function DashboardPage() {
  const { accessToken, user } = useAuth();

  const analytics = useQuery({
    queryKey: ['analytics-overview'],
    enabled: Boolean(accessToken),
    queryFn: () => apiFetch<AnalyticsOverview>('/analytics/overview', { token: accessToken }),
  });

  const activity = useQuery({
    queryKey: ['activity-feed'],
    enabled: Boolean(accessToken),
    queryFn: () =>
      apiFetch<Array<{ id: string; event_type: string; summary: string; actor_name: string | null; created_at: string }>>(
        '/activity',
        { token: accessToken }
      ),
  });

  const s = analytics.data?.summary;

  return (
    <AppShell title="Workspace Dashboard">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-slate-400">
          Welcome back, <span className="font-medium text-slate-200">{user?.fullName}</span> · Tenant:{' '}
          <span className="font-mono text-indigo-300">{user?.orgSlug}</span>
        </p>
        {analytics.data && (
          <span className="rounded-full border border-slate-700 bg-slate-900 px-3 py-1 text-[11px] text-slate-400">
            Analytics engine: <span className="text-emerald-300">{analytics.data.source}</span>
          </span>
        )}
      </div>

      {analytics.isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-24 animate-pulse rounded-xl bg-slate-900" />
          ))}
        </div>
      ) : analytics.isError ? (
        <div role="alert" className="rounded-xl border border-rose-500/40 bg-rose-950/30 p-4 text-sm text-rose-200">
          Could not load live metrics. Start the API server and PostgreSQL database to view real tenant data.
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { label: 'Total Tasks', value: s?.total_tasks ?? 0, tone: 'text-slate-100' },
            { label: 'Completed', value: s?.completed_tasks ?? 0, tone: 'text-emerald-400' },
            { label: 'Blocked', value: s?.blocked_tasks ?? 0, tone: 'text-amber-400' },
            { label: 'Overdue', value: s?.overdue_tasks ?? 0, tone: 'text-rose-400' },
          ].map((kpi) => (
            <div key={kpi.label} className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
              <p className="text-xs font-medium text-slate-400">{kpi.label}</p>
              <p className={`mt-2 text-3xl font-bold tracking-tight ${kpi.tone}`}>{kpi.value}</p>
            </div>
          ))}
        </div>
      )}

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
          <h2 className="text-sm font-semibold text-slate-200">Team Workload</h2>
          <div className="mt-4 space-y-3">
            {(analytics.data?.workload ?? []).length === 0 ? (
              <p className="text-xs text-slate-500">No assigned tasks yet.</p>
            ) : (
              analytics.data!.workload.map((w) => {
                const pct = w.assigned_tasks ? Math.round((w.completed_tasks / w.assigned_tasks) * 100) : 0;
                return (
                  <div key={w.full_name}>
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-300">{w.full_name}</span>
                      <span className="text-slate-400">
                        {w.completed_tasks}/{w.assigned_tasks} done · {w.blocked_tasks} blocked
                      </span>
                    </div>
                    <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-slate-800">
                      <div className="h-full rounded-full bg-indigo-500 transition-all" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>

        <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
          <h2 className="text-sm font-semibold text-slate-200">Recent Activity Timeline</h2>
          <ul className="mt-4 space-y-3">
            {(activity.data ?? []).slice(0, 6).map((a) => (
              <li key={a.id} className="border-l-2 border-indigo-500/50 pl-3 text-xs">
                <p className="text-slate-200">{a.summary}</p>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  {a.actor_name ?? 'System'} · {new Date(a.created_at).toLocaleString()}
                </p>
              </li>
            ))}
            {(activity.data ?? []).length === 0 && (
              <li className="text-xs text-slate-500">Activity events will appear here as tasks are updated.</li>
            )}
          </ul>
        </section>
      </div>
    </AppShell>
  );
}
