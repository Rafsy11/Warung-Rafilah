import type { Metadata } from 'next';
import SignupFormView from '@/components/auth/SignupFormView';

export const metadata: Metadata = {
  title: 'Daftar Usaha — Fahinex POS',
  description: 'Daftarkan usaha UMKM Anda dan mulai gunakan Fahinex POS secara mandiri.',
};

/**
 * Self-service SaaS merchant registration route.
 */
export default function SignupPage() {
  return <SignupFormView />;
}
