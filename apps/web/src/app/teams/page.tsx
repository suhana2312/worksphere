'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { hasPermission } from '@worksphere/shared';
import { AppShell } from '@/components/AppShell';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth';

export default function TeamsPage() {
  const { accessToken, user } = useAuth();
  const qc = useQueryClient();
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'team_member' | 'project_manager' | 'auditor'>('team_member');
  const [lastToken, setLastToken] = useState<string | null>(null);
  const [teamName, setTeamName] = useState('');
  const [teamDesc, setTeamDesc] = useState('');

  const canInvite = user ? hasPermission(user.role, 'member:invite') : false;
  const canManageTeams = user ? hasPermission(user.role, 'team:manage') : false;

  const members = useQuery({
    queryKey: ['members'],
    enabled: Boolean(accessToken),
    queryFn: () => apiFetch<Array<{ id: string; email: string; full_name: string; role: string; status: string }>>('/orgs/members', { token: accessToken }),
  });

  const teams = useQuery({
    queryKey: ['teams'],
    enabled: Boolean(accessToken),
    queryFn: () => apiFetch<Array<{ id: string; name: string; description: string; member_count: number }>>('/orgs/teams', { token: accessToken }),
  });

  const invitations = useQuery({
    queryKey: ['invitations'],
    enabled: Boolean(accessToken),
    queryFn: () => apiFetch<Array<{ id: string; email: string; role: string; status: string }>>('/orgs/invitations', { token: accessToken }),
  });

  const sendInvite = useMutation({
    mutationFn: () =>
      apiFetch<{ inviteToken: string }>('/orgs/invitations', {
        method: 'POST',
        token: accessToken,
        body: JSON.stringify({ email: inviteEmail, role: inviteRole }),
      }),
    onSuccess: (data) => {
      setLastToken(data.inviteToken);
      setInviteEmail('');
      void qc.invalidateQueries({ queryKey: ['invitations'] });
    },
  });

  const revokeInvite = useMutation({
    mutationFn: (id: string) => apiFetch(`/orgs/invitations/${id}`, { method: 'DELETE', token: accessToken }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['invitations'] }),
  });

  const createTeam = useMutation({
    mutationFn: () =>
      apiFetch('/orgs/teams', {
        method: 'POST',
        token: accessToken,
        body: JSON.stringify({ name: teamName, description: teamDesc }),
      }),
    onSuccess: () => {
      setTeamName('');
      setTeamDesc('');
      void qc.invalidateQueries({ queryKey: ['teams'] });
    },
  });

  return (
    <AppShell title="Teams, Members & Invitations">
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
          <h2 className="text-sm font-semibold text-slate-200">Organization Members</h2>
          <ul className="mt-4 divide-y divide-slate-800 text-xs">
            {(members.data ?? []).map((m) => (
              <li key={m.id} className="flex items-center justify-between py-2.5">
                <div>
                  <p className="font-medium text-slate-200">{m.full_name}</p>
                  <p className="text-slate-400">{m.email}</p>
                </div>
                <span className="rounded bg-indigo-500/20 px-2 py-0.5 text-[10px] font-semibold uppercase text-indigo-300">{m.role}</span>
              </li>
            ))}
          </ul>
        </section>

        <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
          <h2 className="text-sm font-semibold text-slate-200">Invite New Member</h2>
          {canInvite ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendInvite.mutate();
              }}
              className="mt-4 space-y-3"
            >
              <input
                type="email"
                required
                placeholder="colleague@company.dev"
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
              />
              <div className="flex gap-2">
                <select
                  value={inviteRole}
                  onChange={(e) => setInviteRole(e.target.value as typeof inviteRole)}
                  className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
                >
                  <option value="team_member">Team Member</option>
                  <option value="project_manager">Project Manager</option>
                  <option value="auditor">Auditor</option>
                </select>
                <button type="submit" className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500">
                  Send Invite
                </button>
              </div>
              {lastToken && (
                <div className="rounded-lg border border-emerald-500/40 bg-emerald-950/20 p-3 text-[11px] text-emerald-200">
                  Invite link ready: <code className="break-all">/invite/{lastToken}</code>
                </div>
              )}
            </form>
          ) : (
            <p className="mt-3 text-xs text-slate-500">Your role does not have permission to invite members.</p>
          )}
          <div className="mt-4 space-y-2 border-t border-slate-800 pt-3">
            {(invitations.data ?? []).map((inv) => (
              <div key={inv.id} className="flex items-center justify-between text-xs">
                <span className="text-slate-300">{inv.email} ({inv.role})</span>
                <div className="flex items-center gap-2">
                  <span className="rounded bg-slate-800 px-2 py-0.5 text-[10px] uppercase text-slate-300">{inv.status}</span>
                  {canInvite && inv.status === 'pending' && (
                    <button type="button" onClick={() => revokeInvite.mutate(inv.id)} className="text-[11px] text-rose-400 hover:underline">Revoke</button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      <section className="mt-6 rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-slate-200">Teams</h2>
          {canManageTeams && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                createTeam.mutate();
              }}
              className="flex flex-wrap gap-2"
            >
              <input placeholder="Team name" required value={teamName} onChange={(e) => setTeamName(e.target.value)} className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100" />
              <input placeholder="Description" value={teamDesc} onChange={(e) => setTeamDesc(e.target.value)} className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100" />
              <button type="submit" className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500">Add Team</button>
            </form>
          )}
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {(teams.data ?? []).map((t) => (
            <div key={t.id} className="rounded-xl border border-slate-800 bg-slate-950/60 p-4">
              <p className="text-sm font-medium text-slate-200">{t.name}</p>
              <p className="mt-1 text-xs text-slate-400">{t.description || 'No description'}</p>
              <p className="mt-2 text-[11px] text-indigo-300">{t.member_count} member(s)</p>
            </div>
          ))}
        </div>
      </section>
    </AppShell>
  );
}
