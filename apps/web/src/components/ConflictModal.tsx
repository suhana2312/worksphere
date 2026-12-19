'use client';

import { AlertTriangle } from 'lucide-react';

export interface ConflictState {
  taskKey: string;
  submittedVersion: number;
  currentVersion: number;
  latestStatus: string;
  onRefresh: () => void;
  onClose: () => void;
}

export function ConflictModal({ conflict }: { conflict: ConflictState | null }) {
  if (!conflict) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="conflict-title"
    >
      <div className="w-full max-w-md rounded-2xl border border-amber-500/40 bg-slate-900 p-6 shadow-2xl">
        <div className="flex items-start gap-3">
          <div className="rounded-lg bg-amber-500/20 p-2 text-amber-400">
            <AlertTriangle className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h2 id="conflict-title" className="text-base font-semibold text-slate-100">
              Edit Conflict Prevented ({conflict.taskKey})
            </h2>
            <p className="mt-1.5 text-sm text-slate-400">
              Another teammate saved changes while you were editing. WorkSphere blocked a silent overwrite (HTTP{' '}
              <span className="font-mono text-amber-300">409 Conflict</span>).
            </p>
          </div>
        </div>
        <div className="mt-4 rounded-lg bg-slate-950 p-3 text-xs text-slate-300">
          <p>
            Your version: <span className="font-mono text-rose-300">v{conflict.submittedVersion}</span>
          </p>
          <p className="mt-1">
            Latest server version: <span className="font-mono text-emerald-300">v{conflict.currentVersion}</span> (status:{' '}
            <strong>{conflict.latestStatus}</strong>)
          </p>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={conflict.onClose}
            className="rounded-lg border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800"
          >
            Dismiss
          </button>
          <button
            type="button"
            onClick={conflict.onRefresh}
            className="rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
          >
            Refresh Latest Task
          </button>
        </div>
      </div>
    </div>
  );
}
