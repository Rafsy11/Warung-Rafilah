import React from 'react';
import { SignupSkeleton } from '@/components/auth/AuthSkeletons';

/**
 * Route-specific loading skeleton for `/signup`.
 */
export default function SignupLoading() {
  return <SignupSkeleton />;
}
