import React from 'react';
import { ResetPasswordSkeleton } from '@/components/auth/AuthSkeletons';

/**
 * Route-specific loading skeleton for `/reset-password`.
 */
export default function ResetPasswordLoading() {
  return <ResetPasswordSkeleton />;
}
