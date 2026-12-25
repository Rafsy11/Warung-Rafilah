import React from 'react';
import { ForgotPasswordSkeleton } from '@/components/auth/AuthSkeletons';

/**
 * Route-specific loading skeleton for `/forgot-password`.
 */
export default function ForgotPasswordLoading() {
  return <ForgotPasswordSkeleton />;
}
