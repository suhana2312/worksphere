'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  FolderKanban,
  LayoutDashboard,
  LogOut,
  Menu,
  Settings,
  ShieldCheck,
  Sparkles,
  Users,
  Workflow,
  X,
} from 'lucide-react';
import { hasPermission } from '@worksphere/shared';
import { useAuth } from '@/lib/auth';
import { AiAssistantDrawer } from './AiAssistantDrawer';

const NAV_ITEMS = [
  { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard, perm: 'org:read' as const },
  { href: '/projects', label: 'Projects & Tasks', icon: FolderKanban, perm: 'project:read' as const },
  { href: '/teams', label: 'Teams & Invites', icon: Users, perm: 'member:read' as const },
  { href: '/workflows', label: 'Workflows & DLQ', icon: Workflow, perm: 'workflow:read' as const },
  { href: '/analytics', label: 'Analytics', icon: BarChart3, perm: 'analytics:read' as const },
  { href: '/approvals', label: 'AI Approvals', icon: ShieldCheck, perm: 'ai:use' as const },
  { href: '/audit-logs', label: 'Audit Logs', icon: Activity, perm: 'audit:read' as const },
  { href: '/settings', label: 'Settings', icon: Settings, perm: 'org:read' as const },
];

export function AppShell({ title, children }: { title: string; children: React.ReactNode }) {
  const { user, loading, logout } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);

  useEffect(() => {
    if (!loading && !user) {
      router.replace('/login');
    }
  }, [loading, user, router]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobileOpen(false);
        setAiOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (loading || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 text-slate-400">
        <span className="animate-pulse text-sm">Loading workspace…</span>
      </div>
    );
  }

  const visibleNav = NAV_ITEMS.filter((item) => hasPermission(user.role, item.perm));
  const canUseAi = hasPermission(user.role, 'ai:use');

  return (
    <div className="flex min-h-screen bg-slate-950 text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 flex-col border-r border-slate-800/80 bg-slate-900/70 lg:flex">
        <div className="flex h-16 items-center gap-2.5 border-b border-slate-800 px-5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 font-bold text-white shadow-sm shadow-indigo-500/30">
            W
          </div>
          <div>
            <p className="text-sm font-semibold leading-none tracking-tight">WorkSphere</p>
            <p className="mt-1 text-[11px] text-slate-400">{user.orgName}</p>
          </div>
        </div>

        <nav aria-label="Main navigation" className="flex-1 space-y-1 p-3">
          {visibleNav.map((item) => {
            const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition ${
                  active
                    ? 'bg-indigo-600/20 text-indigo-300 ring-1 ring-inset ring-indigo-500/30'
                    : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-100'
                }`}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-slate-800 p-4">
          <div className="mb-3 rounded-lg bg-slate-800/60 p-3">
            <p className="truncate text-xs font-medium text-slate-200">{user.fullName}</p>
            <p className="truncate text-[11px] text-slate-400">{user.email}</p>
            <span className="mt-2 inline-block rounded bg-indigo-500/20 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-indigo-300">
              {user.role.replace('_', ' ')}
            </span>
          </div>
          <button
            type="button"
            onClick={() => void logout().then(() => router.push('/login'))}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-700 px-3 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            Sign out
          </button>
        </div>
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation menu">
          <div className="fixed inset-0 bg-black/60" onClick={() => setMobileOpen(false)} />
          <aside className="relative z-10 flex w-64 flex-col bg-slate-900 p-4 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <span className="font-semibold">WorkSphere</span>
              <button
                type="button"
                aria-label="Close navigation menu"
                onClick={() => setMobileOpen(false)}
                className="rounded p-1 text-slate-400 hover:bg-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav aria-label="Mobile navigation" className="space-y-1">
              {visibleNav.map((item) => {
                const Icon = item.icon;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMobileOpen(false)}
                    className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-slate-300 hover:bg-slate-800"
                  >
                    <Icon className="h-4 w-4" aria-hidden="true" />
                    {item.label}
                  </Link>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between border-b border-slate-800/80 bg-slate-950/90 px-4 backdrop-blur lg:px-8">
          <div className="flex items-center gap-3">
            <button
              type="button"
              aria-label="Open navigation menu"
              onClick={() => setMobileOpen(true)}
              className="rounded-lg p-2 text-slate-400 hover:bg-slate-800 lg:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>
            <h1 className="text-lg font-semibold tracking-tight text-slate-100">{title}</h1>
          </div>

          <div className="flex items-center gap-3">
            {canUseAi && (
              <button
                type="button"
                onClick={() => setAiOpen(true)}
                className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm shadow-indigo-500/30 transition hover:bg-indigo-500"
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                AI Assistant
              </button>
            )}
          </div>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 p-4 lg:p-8">{children}</main>
      </div>

      {canUseAi && (
        <AiAssistantDrawer open={aiOpen} onClose={() => setAiOpen(false)} />
      )}
    </div>
  );
}
