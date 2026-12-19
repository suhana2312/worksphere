'use client';

import { useParams } from 'next/navigation';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { hasPermission } from '@worksphere/shared';
import { AppShell } from '@/components/AppShell';
import { API_BASE, apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth';

interface TaskDetail {
  id: string;
  task_key: string;
  title: string;
  description: string;
  status: string;
  priority: string;
  version: number;
  project_key: string;
  assignee_name: string | null;
  subtasks: Array<{ id: string; task_key: string; title: string; status: string }>;
  comments: Array<{ id: string; author_name: string; body: string; created_at: string }>;
  attachments: Array<{ id: string; filename: string; mime_type: string; size_bytes: number }>;
  activity: Array<{ id: string; summary: string; actor_name: string | null; created_at: string }>;
}

export default function TaskDetailPage() {
  const params = useParams<{ id: string }>();
  const { accessToken, user } = useAuth();
  const qc = useQueryClient();
  const [commentBody, setCommentBody] = useState('');
  const canComment = user ? hasPermission(user.role, 'comment:create') : false;

  const detail = useQuery({
    queryKey: ['task', params.id],
    enabled: Boolean(accessToken && params.id),
    queryFn: () => apiFetch<TaskDetail>(`/tasks/${params.id}`, { token: accessToken }),
  });

  const addComment = useMutation({
    mutationFn: () =>
      apiFetch(`/tasks/${params.id}/comments`, {
        method: 'POST',
        token: accessToken,
        body: JSON.stringify({ body: commentBody }),
      }),
    onSuccess: () => {
      setCommentBody('');
      void qc.invalidateQueries({ queryKey: ['task', params.id] });
    },
  });

  const t = detail.data;

  return (
    <AppShell title={t ? `${t.task_key} — ${t.title}` : 'Task Detail'}>
      {detail.isLoading ? (
        <p className="text-sm text-slate-400">Loading task…</p>
      ) : !t ? (
        <p className="text-sm text-rose-300">Task not found or access denied.</p>
      ) : (
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="space-y-6 lg:col-span-2">
            <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
              <div className="flex flex-wrap gap-2 text-xs">
                <span className="rounded bg-indigo-500/20 px-2 py-0.5 font-mono text-indigo-300">{t.task_key}</span>
                <span className="rounded bg-slate-800 px-2 py-0.5 uppercase text-slate-200">{t.status}</span>
                <span className="rounded bg-amber-500/20 px-2 py-0.5 uppercase text-amber-300">{t.priority}</span>
                <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-slate-400">v{t.version}</span>
              </div>
              <p className="mt-4 text-sm text-slate-300">{t.description || 'No description provided.'}</p>
            </section>

            <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
              <h2 className="text-sm font-semibold text-slate-200">Comments ({t.comments.length})</h2>
              <div className="mt-3 space-y-3">
                {t.comments.map((c) => (
                  <div key={c.id} className="rounded-xl bg-slate-950/70 p-3 text-xs">
                    <p className="font-medium text-indigo-300">{c.author_name}</p>
                    <p className="mt-1 text-slate-200">{c.body}</p>
                    <p className="mt-1 text-[10px] text-slate-500">{new Date(c.created_at).toLocaleString()}</p>
                  </div>
                ))}
                {t.comments.length === 0 && <p className="text-xs text-slate-500">No comments yet.</p>}
              </div>
              {canComment && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (commentBody.trim()) addComment.mutate();
                  }}
                  className="mt-4 flex gap-2"
                >
                  <input
                    value={commentBody}
                    onChange={(e) => setCommentBody(e.target.value)}
                    placeholder="Add a comment…"
                    className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
                  />
                  <button type="submit" className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500">Post</button>
                </form>
              )}
            </section>

            <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
              <h2 className="text-sm font-semibold text-slate-200">Subtasks ({t.subtasks.length})</h2>
              <ul className="mt-3 space-y-2 text-xs">
                {t.subtasks.map((st) => (
                  <li key={st.id} className="flex justify-between rounded bg-slate-950/60 px-3 py-2">
                    <span><span className="font-mono text-indigo-300">{st.task_key}</span> {st.title}</span>
                    <span className="text-slate-400">{st.status}</span>
                  </li>
                ))}
                {t.subtasks.length === 0 && <li className="text-slate-500">No subtasks attached.</li>}
              </ul>
            </section>
          </div>

          <div className="space-y-6">
            <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
              <h2 className="text-sm font-semibold text-slate-200">Attachments ({t.attachments.length})</h2>
              <ul className="mt-3 space-y-2 text-xs">
                {t.attachments.map((a) => (
                  <li key={a.id} className="flex items-center justify-between">
                    <a href={`${API_BASE}/tasks/${t.id}/attachments/${a.id}`} className="truncate text-indigo-400 hover:underline">{a.filename}</a>
                    <span className="text-slate-500">{Math.round(a.size_bytes / 1024)} KB</span>
                  </li>
                ))}
                {t.attachments.length === 0 && <li className="text-slate-500">No attachments yet.</li>}
              </ul>
            </section>

            <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
              <h2 className="text-sm font-semibold text-slate-200">Activity Timeline</h2>
              <ul className="mt-3 space-y-2.5 text-xs">
                {t.activity.map((ev) => (
                  <li key={ev.id} className="border-l-2 border-indigo-500/40 pl-3">
                    <p className="text-slate-200">{ev.summary}</p>
                    <p className="text-[10px] text-slate-500">{ev.actor_name ?? 'System'} · {new Date(ev.created_at).toLocaleString()}</p>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </div>
      )}
    </AppShell>
  );
}
