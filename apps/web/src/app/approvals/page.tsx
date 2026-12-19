'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { hasPermission } from '@worksphere/shared';
import { AppShell } from '@/components/AppShell';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth';

interface ApprovalRow {
  id: string;
  tool_name: string;
  proposed_args: Record<string, unknown>;
  risk_level: string;
  reason: string;
  status: string;
  requested_by_name: string;
  decided_by_name: string | null;
  created_at: string;
}

export default function ApprovalsPage() {
  const { accessToken, user } = useAuth();
  const qc = useQueryClient();
  const canApprove = user ? hasPermission(user.role, 'ai:approve_action') : false;

  const approvals = useQuery({
    queryKey: ['approvals'],
    enabled: Boolean(accessToken),
    queryFn: () => apiFetch<ApprovalRow[]>('/approvals', { token: accessToken }),
  });

  const decide = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: 'approve' | 'reject' }) =>
      apiFetch(`/approvals/${id}/decide`, {
        method: 'POST',
        token: accessToken,
        body: JSON.stringify({ decision }),
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['approvals'] }),
  });

  return (
    <AppShell title="Human-in-the-Loop AI Approvals">
      <p className="mb-4 text-xs text-slate-400">
        Every consequential write action proposed by an AI agent or MCP tool pauses here for explicit human review, idempotent execution, and audit logging.
      </p>

      <div className="space-y-3">
        {(approvals.data ?? []).map((a) => (
          <div key={a.id} className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="font-mono text-xs font-semibold text-indigo-300">{a.tool_name}</span>
                <span className="ml-2 rounded bg-amber-500/20 px-2 py-0.5 text-[10px] font-semibold uppercase text-amber-300">
                  {a.risk_level} risk
                </span>
              </div>
              <span className="rounded-full bg-slate-800 px-2.5 py-0.5 text-[10px] font-semibold uppercase text-slate-300">
                {a.status}
              </span>
            </div>
            <p className="mt-2 text-xs text-slate-300">{a.reason}</p>
            <pre className="mt-3 overflow-x-auto rounded-lg bg-slate-950 p-3 text-[11px] text-slate-400">
              {JSON.stringify(a.proposed_args, null, 2)}
            </pre>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <p className="text-[11px] text-slate-500">
                Requested by {a.requested_by_name}
                {a.decided_by_name ? ` · Decided by ${a.decided_by_name}` : ''}
              </p>
              {a.status === 'pending' && canApprove && (
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => decide.mutate({ id: a.id, decision: 'reject' })}
                    className="rounded-lg border border-rose-500/40 px-3 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-950/30"
                  >
                    Reject
                  </button>
                  <button
                    type="button"
                    onClick={() => decide.mutate({ id: a.id, decision: 'approve' })}
                    className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
                  >
                    Approve & Execute
                  </button>
                </div>
              )}
            </div>
          </div>
        ))}
        {(approvals.data ?? []).length === 0 && (
          <div className="rounded-2xl border border-slate-800 bg-slate-900/50 p-8 text-center text-xs text-slate-500">
            No pending or historical AI approval requests.
          </div>
        )}
      </div>
    </AppShell>
  );
}
