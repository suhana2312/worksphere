'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { TASK_STATUSES, TaskStatus, hasPermission } from '@worksphere/shared';
import { AppShell } from '@/components/AppShell';
import { ConflictModal, ConflictState } from '@/components/ConflictModal';
import { ApiClientError, apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth';

interface TaskRow {
  id: string;
  task_key: string;
  title: string;
  status: TaskStatus;
  priority: string;
  version: number;
  project_key: string;
  assignee_name: string | null;
}

export default function ProjectsPage() {
  const { accessToken, user } = useAuth();
  const qc = useQueryClient();
  const [statusFilter, setStatusFilter] = useState('');
  const [conflict, setConflict] = useState<ConflictState | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const canEdit = user ? hasPermission(user.role, 'task:update') : false;

  const projects = useQuery({
    queryKey: ['projects'],
    enabled: Boolean(accessToken),
    queryFn: () =>
      apiFetch<Array<{ id: string; key: string; name: string; status: string; task_count: number; done_count: number }>>(
        '/projects',
        { token: accessToken }
      ),
  });

  const tasks = useQuery({
    queryKey: ['tasks', statusFilter],
    enabled: Boolean(accessToken),
    queryFn: () =>
      apiFetch<TaskRow[]>(`/tasks${statusFilter ? `?status=${statusFilter}` : ''}`, { token: accessToken }),
  });

  const updateStatus = useMutation({
    mutationFn: ({ id, version, status }: { id: string; version: number; status: TaskStatus }) =>
      apiFetch<TaskRow>(`/tasks/${id}`, {
        method: 'PATCH',
        token: accessToken,
        body: JSON.stringify({ version, status }),
      }),
    onSuccess: () => {
      setErrorMsg(null);
      void qc.invalidateQueries({ queryKey: ['tasks'] });
      void qc.invalidateQueries({ queryKey: ['analytics-overview'] });
    },
    onError: (err, vars) => {
      if (err instanceof ApiClientError && err.status === 409) {
        const d = err.details as {
          currentVersion: number;
          submittedVersion: number;
          latestTask?: { taskKey: string; status: string };
        };
        setConflict({
          taskKey: d?.latestTask?.taskKey ?? vars.id,
          submittedVersion: d?.submittedVersion ?? vars.version,
          currentVersion: d?.currentVersion ?? vars.version + 1,
          latestStatus: d?.latestTask?.status ?? 'updated',
          onRefresh: () => {
            setConflict(null);
            void qc.invalidateQueries({ queryKey: ['tasks'] });
          },
          onClose: () => setConflict(null),
        });
      } else {
        setErrorMsg((err as Error).message);
      }
    },
  });

  return (
    <AppShell title="Projects & Tasks">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {(projects.data ?? []).map((p) => (
          <div key={p.id} className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
            <div className="flex items-center justify-between">
              <span className="font-mono text-xs font-semibold text-indigo-300">{p.key}</span>
              <span className="rounded-full bg-slate-800 px-2 py-0.5 text-[10px] uppercase text-slate-300">
                {p.status}
              </span>
            </div>
            <h2 className="mt-2 text-base font-semibold text-slate-100">{p.name}</h2>
            <p className="mt-2 text-xs text-slate-400">
              {p.done_count} / {p.task_count} tasks complete
            </p>
          </div>
        ))}
      </div>

      <section className="mt-8 rounded-2xl border border-slate-800 bg-slate-900/70">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 p-4">
          <h2 className="text-sm font-semibold text-slate-200">Tasks (Optimistic Concurrency Protected)</h2>
          <select
            aria-label="Filter tasks by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-200"
          >
            <option value="">All statuses</option>
            {TASK_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s.replace('_', ' ')}
              </option>
            ))}
          </select>
        </div>

        {errorMsg && (
          <div role="alert" className="m-4 rounded-lg border border-rose-500/40 bg-rose-950/30 p-3 text-xs text-rose-200">
            {errorMsg}
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-3">Key</th>
                <th className="px-4 py-3">Title</th>
                <th className="px-4 py-3">Priority</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Version</th>
                <th className="px-4 py-3">Assignee</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {(tasks.data ?? []).map((t) => (
                <tr key={t.id} className="hover:bg-slate-800/30">
                  <td className="px-4 py-3 font-mono font-semibold text-indigo-300">
                    <Link href={`/tasks/${t.id}`} className="hover:underline">{t.task_key}</Link>
                  </td>
                  <td className="px-4 py-3 text-slate-200">{t.title}</td>
                  <td className="px-4 py-3">
                    <span
                      className={`rounded px-2 py-0.5 text-[10px] font-semibold uppercase ${
                        t.priority === 'critical'
                          ? 'bg-rose-500/20 text-rose-300'
                          : t.priority === 'high'
                            ? 'bg-amber-500/20 text-amber-300'
                            : 'bg-slate-800 text-slate-300'
                      }`}
                    >
                      {t.priority}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    {canEdit ? (
                      <select
                        aria-label={`Change status for ${t.task_key}`}
                        value={t.status}
                        onChange={(e) =>
                          updateStatus.mutate({ id: t.id, version: t.version, status: e.target.value as TaskStatus })
                        }
                        className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-200"
                      >
                        {TASK_STATUSES.map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span className="text-slate-300">{t.status}</span>
                    )}
                  </td>
                  <td className="px-4 py-3 font-mono text-slate-400">v{t.version}</td>
                  <td className="px-4 py-3 text-slate-400">{t.assignee_name ?? 'Unassigned'}</td>
                </tr>
              ))}
              {(tasks.data ?? []).length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                    No tasks found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <ConflictModal conflict={conflict} />
    </AppShell>
  );
}
