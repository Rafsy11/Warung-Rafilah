'use client';

import React from 'react';
import { usePathname } from 'next/navigation';
import {
  resolveAuthRouteSegment,
  useAuthLoadingAnnouncer,
} from '@/components/auth/AuthSplitShell';
import {
  ForgotPasswordSkeleton,
  LoginSkeleton,
  ResetPasswordSkeleton,
  SignupSkeleton,
} from '@/components/auth/AuthSkeletons';

/**
 * Selects the matching auth skeleton during group-level `(auth)` Suspense fallbacks
 * (such as warm sibling route refetches), prioritizing the clicked target link over
 * the current pathname.
 *
 * @returns Route-matched auth skeleton component.
 * @example
 * <AuthGroupFallbackSkeleton />
 */
export default function AuthGroupFallbackSkeleton() {
  const { pendingRoute } = useAuthLoadingAnnouncer();
  const pathname = usePathname();
  const target = pendingRoute ?? resolveAuthRouteSegment(pathname);

  switch (target) {
    case 'signup':
      return <SignupSkeleton />;
    case 'forgot-password':
      return <ForgotPasswordSkeleton />;
    case 'reset-password':
      return <ResetPasswordSkeleton />;
    default:
      return <LoginSkeleton />;
  }
}
