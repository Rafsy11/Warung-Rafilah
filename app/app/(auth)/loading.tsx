import React from 'react';
import AuthGroupFallbackSkeleton from '@/components/auth/AuthGroupFallbackSkeleton';

/**
 * Group-level fallback skeleton inside `AuthSplitShell` that tracks the pending
 * target auth route so warm sibling refetches never flash the wrong form silhouette.
 */
export default function AuthLoading() {
  return <AuthGroupFallbackSkeleton />;
}
