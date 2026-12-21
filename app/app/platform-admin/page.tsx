import type { Metadata } from 'next';
import { PlatformAdminConsole } from '@/components/platform/PlatformAdminConsole';

export const metadata: Metadata = {
  title: 'Platform Admin — Fahinex POS',
  description: 'Konsol manajemen tenant, langganan SaaS, dan pemulihan akses owner Fahinex POS.',
  robots: { index: false, follow: false },
};

export default function PlatformAdminPage() {
  return <PlatformAdminConsole />;
}
