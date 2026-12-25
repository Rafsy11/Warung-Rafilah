'use client';

import { useEffect } from 'react';
import { useAuthLoadingAnnouncer } from '@/components/auth/AuthSplitShell';

export interface AuthLoadingStatusEffectProps {
  message: string;
}

/**
 * Triggers the persistent polite live region in `AuthSplitShell` when a route
 * skeleton mounts and clears it immediately on unmount.
 *
 * @param props.message Localized loading message announced to assistive technologies.
 * @returns Null (side-effect only component).
 * @example
 * <AuthLoadingStatusEffect message="Memuat formulir pendaftaran usaha..." />
 */
export default function AuthLoadingStatusEffect({ message }: AuthLoadingStatusEffectProps) {
  const { announceLoading, clearLoading } = useAuthLoadingAnnouncer();

  useEffect(() => {
    announceLoading(message);
    return () => {
      clearLoading();
    };
  }, [message, announceLoading, clearLoading]);

  return null;
}
