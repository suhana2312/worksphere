import type { Metadata } from 'next';
import './globals.css';
import { Providers } from '@/components/Providers';

export const metadata: Metadata = {
  title: 'WorkSphere — Multi-Tenant Project Management & Workflow Automation',
  description:
    'Enterprise multi-tenant SaaS platform with role-based layouts, optimistic concurrency, resilient queues, analytics, and grounded AI assistance.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
