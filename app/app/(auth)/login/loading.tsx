import React from 'react';
import { LoginSkeleton } from '@/components/auth/AuthSkeletons';

/**
 * Route-specific loading skeleton for `/login`.
 */
export default function LoginLoading() {
  return <LoginSkeleton />;
}
