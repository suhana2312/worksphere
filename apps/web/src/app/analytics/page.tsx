'use client';

import { useQuery } from '@tanstack/react-query';
import { AppShell } from '@/components/AppShell';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth';

interface FullAnalytics {
  source: string;
  summary: { total_tasks: number; completed_tasks: number; blocked_tasks: number; overdue_tasks: number; avg_cycle_hours: string | number };
  fastapi?: { health_score: number; health_status: string; completion_rate_pct: number; anomalies: string[] };
  cycleTime?: { avg_cycle_hours: number; sla_target_hours: number; within_sla: boolean; performance_band: string };
  delivery?: { on_time_ratio_pct: number; throughput_pct: number; delivery_risk: string };
}

export default function AnalyticsPage() {
  const { accessToken } = useAuth();
  const data = useQuery({
    queryKey: ['analytics-overview'],
    enabled: Boolean(accessToken),
    queryFn: () => apiFetch<FullAnalytics>('/analytics/overview', { token: accessToken }),
  });

  const aiObs = useQuery({
    queryKey: ['ai-observability'],
    enabled: Boolean(accessToken),
    queryFn: () =>
      apiFetch<{ total_requests: number; blocked_requests: number; fallback_requests: number; avg_latency_ms: string; total_tokens: number; total_cost_usd: string }>(
        '/ai/observability',
        { token: accessToken }
      ),
  });

  const d = data.data;

  return (
    <AppShell title="Analytics & AI Observability">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
          <p className="text-xs text-slate-400">Project Health Score</p>
          <p className="mt-2 text-3xl font-bold text-indigo-300">{d?.fastapi?.health_score ?? '—'}</p>
          <p className="mt-1 text-[11px] uppercase text-slate-400">{d?.fastapi?.health_status ?? d?.source ?? ''}</p>
        </div>
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
          <p className="text-xs text-slate-400">Cycle-Time SLA Band</p>
          <p className="mt-2 text-3xl font-bold text-emerald-300">{d?.cycleTime?.avg_cycle_hours ?? 0}h</p>
          <p className="mt-1 text-[11px] uppercase text-slate-400">{d?.cycleTime?.performance_band ?? 'n/a'}</p>
        </div>
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
          <p className="text-xs text-slate-400">On-Time Delivery</p>
          <p className="mt-2 text-3xl font-bold text-amber-300">{d?.delivery?.on_time_ratio_pct ?? 0}%</p>
          <p className="mt-1 text-[11px] uppercase text-slate-400">Risk: {d?.delivery?.delivery_risk ?? 'n/a'}</p>
        </div>
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
          <p className="text-xs text-slate-400">AI Requests / Blocked</p>
          <p className="mt-2 text-3xl font-bold text-slate-100">{aiObs.data?.total_requests ?? 0} / <span className="text-rose-400">{aiObs.data?.blocked_requests ?? 0}</span></p>
          <p className="mt-1 text-[11px] text-slate-400">Tokens: {aiObs.data?.total_tokens ?? 0} · Cost: \${aiObs.data?.total_cost_usd ?? '0'}</p>
        </div>
      </div>

      {d?.fastapi?.anomalies && d.fastapi.anomalies.length > 0 && (
        <section className="mt-6 rounded-2xl border border-amber-500/40 bg-amber-950/20 p-5">
          <h2 className="text-sm font-semibold text-amber-300">Detected Delivery Anomalies</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-amber-100">
            {d.fastapi.anomalies.map((a) => <li key={a}>{a}</li>)}
          </ul>
        </section>
      )}
    </AppShell>
  );
}
