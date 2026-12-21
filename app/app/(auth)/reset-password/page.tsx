import type { Metadata } from 'next';
import ResetPasswordFormView from '@/components/auth/ResetPasswordFormView';

export const metadata: Metadata = {
  title: 'Reset Password — Fahinex POS',
  description: 'Atur ulang password akun Fahinex POS Anda menggunakan tautan reset yang valid.',
};

/**
 * Password reset completion route rendered inside the shared `AuthSplitShell`.
 */
export default function ResetPasswordPage() {
  return <ResetPasswordFormView />;
}
