import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { isPlatformAdminConfigured } from '@/lib/auth/platform-admin';
import { PlatformAdminConsole } from '@/components/platform/PlatformAdminConsole';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Platform Admin — Fahinex POS',
  description: 'Konsol manajemen tenant, langganan SaaS, dan pemulihan akses owner Fahinex POS.',
  robots: { index: false, follow: false },
};

export default function PlatformAdminPage() {
  if (!isPlatformAdminConfigured()) {
    notFound();
  }
  return <PlatformAdminConsole />;
}
