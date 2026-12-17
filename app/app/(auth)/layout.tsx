import React from 'react';
import AuthSplitShell from '@/components/auth/AuthSplitShell';

/**
 * Shared route-group layout for `/login` and `/signup`.
 * Keeps the 60/40 split shell and illustration mounted during auth route navigation.
 */
export default function AuthLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return <AuthSplitShell>{children}</AuthSplitShell>;
}
