import type { Metadata } from 'next';
import { getPublicStoreBranding } from '@/lib/store-settings';
import LoginFormView from '@/components/auth/LoginFormView';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Masuk — Fahinex POS',
  description: 'Masuk ke ruang kerja kasir dan manajemen toko Fahinex POS.',
};

/**
 * Server-rendered sign-in route that pre-hydrates public merchant branding
 * directly from PostgreSQL to avoid initial default-name flash and 401 console noise.
 */
export default async function LoginPage() {
  const initialBranding = await getPublicStoreBranding();
  return <LoginFormView initialBranding={initialBranding} />;
}
