'use client';

import React, { useEffect } from 'react';
import Link from 'next/link';
import { AlertTriangle, RefreshCw, ArrowLeft } from 'lucide-react';
import FahinexLogo from '@/components/brand/FahinexLogo';

interface RootErrorProps {
  error: Error & { digest?: string };
  reset: () => void;
}

/**
 * Branded Next.js App Router error boundary with safe recovery actions.
 *
 * @param props.error Caught runtime error instance
 * @param props.reset Next.js boundary reset callback
 */
export default function RootError({ error, reset }: RootErrorProps) {
  useEffect(() => {
    console.error('[Fahinex POS Error Boundary]', error);
  }, [error]);

  return (
    <main className="min-h-[100dvh] w-full bg-background text-on-background flex items-center justify-center p-6">
      <section className="w-full max-w-md rounded-2xl border border-outline-variant bg-surface-container-lowest p-6 sm:p-7 flex flex-col gap-5">
        <div className="flex items-center justify-between gap-3">
          <FahinexLogo variant="horizontal" tone="auto" size="sm" />
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-error-container text-on-error-container text-xs font-semibold">
            <AlertTriangle size={14} aria-hidden="true" />
            Gangguan Tampilan
          </span>
        </div>

        <div className="flex flex-col gap-1.5">
          <h1 className="font-heading text-xl font-bold text-on-surface">
            Terjadi kendala pada halaman ini
          </h1>
          <p className="text-sm text-on-surface-variant leading-relaxed">
            Data transaksi dan stok Anda tetap aman di server. Coba muat ulang halaman ini atau kembali ke layar kasir utama.
          </p>
          {error.digest && (
            <p className="mt-1 font-mono text-xs text-on-surface-variant">
              Kode referensi: {error.digest}
            </p>
          )}
        </div>

        <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
          <button
            type="button"
            onClick={reset}
            className="flex-1 min-h-11 bg-primary hover:bg-primary-hover text-on-primary text-sm font-semibold rounded-xl px-4 py-2.5 inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <RefreshCw size={16} aria-hidden="true" />
            <span>Coba Muat Ulang</span>
          </button>
          <Link
            href="/"
            className="flex-1 min-h-11 bg-surface-container-low hover:bg-surface-container-high text-on-surface border border-outline-variant text-sm font-semibold rounded-xl px-4 py-2.5 inline-flex items-center justify-center gap-2 transition-colors"
          >
            <ArrowLeft size={16} aria-hidden="true" />
            <span>Kembali ke Kasir</span>
          </Link>
        </div>
      </section>
    </main>
  );
}
