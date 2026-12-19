import Link from 'next/link';
import { ArrowRight, Lock, ShieldCheck, Sparkles, Workflow } from 'lucide-react';

export default function HomePage() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-slate-950 px-6 py-16 text-center text-slate-100">
      <div className="inline-flex items-center gap-2 rounded-full border border-indigo-500/30 bg-indigo-500/10 px-4 py-1.5 text-xs font-medium text-indigo-300">
        <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
        Multi-Tenant SaaS · Grounded AI & Agentic Workflows
      </div>
      <h1 className="mt-6 max-w-3xl text-4xl font-bold tracking-tight sm:text-6xl">
        Work<span className="text-indigo-400">Sphere</span>
      </h1>
      <p className="mt-4 max-w-2xl text-base text-slate-400 sm:text-lg">
        Plan projects, prevent silent concurrent overwrites, automate workflows with idempotent retries, and query verified tenant-isolated records through human-approved AI tools.
      </p>
      <div className="mt-8 flex flex-wrap justify-center gap-4">
        <Link
          href="/login"
          className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-6 py-3 text-sm font-semibold text-white shadow-lg shadow-indigo-600/25 transition hover:bg-indigo-500"
        >
          Sign in to Workspace
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Link>
        <Link
          href="/dashboard"
          className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-900 px-6 py-3 text-sm font-semibold text-slate-200 transition hover:bg-slate-800"
        >
          Open Dashboard
        </Link>
      </div>
      <div className="mt-14 grid max-w-4xl gap-4 text-left sm:grid-cols-3">
        {[
          { icon: Lock, title: 'Strict Tenant Isolation', desc: 'Server-side RBAC across 5 roles on APIs, RAG retrieval, WebSockets, and MCP tools.' },
          { icon: Workflow, title: 'Resilient Automation', desc: 'Optimistic concurrency (409), idempotent retries, and dead-letter queue recovery.' },
          { icon: ShieldCheck, title: 'Human-Approved AI', desc: 'Grounded citations, prompt-injection defense, and approval gates on write actions.' },
        ].map((f) => {
          const Icon = f.icon;
          return (
            <div key={f.title} className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
              <Icon className="h-5 w-5 text-indigo-400" aria-hidden="true" />
              <h2 className="mt-3 text-sm font-semibold">{f.title}</h2>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-400">{f.desc}</p>
            </div>
          );
        })}
      </div>
    </main>
  );
}
