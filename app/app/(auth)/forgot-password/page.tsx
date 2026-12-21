import type { Metadata } from 'next';
import ForgotPasswordFormView from '@/components/auth/ForgotPasswordFormView';

export const metadata: Metadata = {
  title: 'Lupa Password — Fahinex POS',
  description: 'Minta tautan reset password untuk akun Fahinex POS Anda.',
};

/**
 * Self-service forgot-password route rendered inside the shared `AuthSplitShell`.
 */
export default function ForgotPasswordPage() {
  return <ForgotPasswordFormView />;
}
