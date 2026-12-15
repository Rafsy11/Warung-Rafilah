import React from 'react';
import FahinexLogo from '@/components/brand/FahinexLogo';

/**
 * Branded root loading fallback for Next.js App Router transitions.
 */
export default function RootLoading() {
  return (
    <main
      role="status"
      aria-live="polite"
      aria-label="Memuat Fahinex POS"
      className="min-h-[100dvh] w-full bg-background text-on-background flex flex-col items-center justify-center p-6 gap-5"
    >
      <FahinexLogo variant="horizontal" tone="auto" size="md" />
      <div className="flex items-center gap-2.5 text-sm text-on-surface-variant font-medium">
        <progress className="login-spinner text-primary" aria-label="Memuat halaman" />
        <span>Menyiapkan ruang kerja POS...</span>
      </div>
    </main>
  );
}
