'use client';

import { useQuery } from '@tanstack/react-query';
import { AppShell } from '@/components/AppShell';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth';

export default function AuditLogsPage() {
  const { accessToken } = useAuth();
  const logs = useQuery({
    queryKey: ['audit-logs'],
    enabled: Boolean(accessToken),
    queryFn: () =>
      apiFetch<
        Array<{
          id: string;
          action: string;
          actor_email: string | null;
          actor_role: string | null;
          outcome: string;
          resource_type: string;
          created_at: string;
        }>
      >('/audit-logs', { token: accessToken }),
  });

  return (
    <AppShell title="Compliance Audit Logs">
      <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/70">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-500">
            <tr>
              <th className="px-4 py-3">Timestamp</th>
              <th className="px-4 py-3">Actor</th>
              <th className="px-4 py-3">Role</th>
              <th className="px-4 py-3">Action</th>
              <th className="px-4 py-3">Outcome</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {(logs.data ?? []).map((row) => (
              <tr key={row.id}>
                <td className="px-4 py-3 text-slate-400">{new Date(row.created_at).toLocaleString()}</td>
                <td className="px-4 py-3 text-slate-200">{row.actor_email ?? 'system'}</td>
                <td className="px-4 py-3 font-mono text-slate-400">{row.actor_role ?? '-'}</td>
                <td className="px-4 py-3 font-mono text-indigo-300">{row.action}</td>
                <td className="px-4 py-3">
                  <span
                    className={`rounded px-2 py-0.5 text-[10px] font-semibold uppercase ${
                      row.outcome === 'success'
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-rose-500/20 text-rose-300'
                    }`}
                  >
                    {row.outcome}
                  </span>
                </td>
              </tr>
            ))}
            {(logs.data ?? []).length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                  No audit events available.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </AppShell>
  );
}
