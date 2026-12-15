import React from 'react';
import Link from 'next/link';
import { ArrowLeft, BarChart3 } from 'lucide-react';
import FahinexLogo from '@/components/brand/FahinexLogo';

/**
 * Branded Fahinex 404 fallback page for unmatched application routes.
 */
export default function NotFound() {
  return (
    <main className="min-h-[100dvh] w-full bg-background text-on-background flex items-center justify-center p-6">
      <section className="w-full max-w-md rounded-2xl border border-outline-variant bg-surface-container-lowest p-6 sm:p-7 flex flex-col gap-5">
        <div className="flex items-center justify-between gap-3">
          <FahinexLogo variant="horizontal" tone="auto" size="sm" />
          <span className="font-mono text-xs font-bold px-2.5 py-1 rounded-md bg-surface-container-high text-on-surface-variant border border-outline-variant">
            404
          </span>
        </div>

        <div className="flex flex-col gap-1.5">
          <h1 className="font-heading text-xl font-bold text-on-surface">
            Halaman tidak ditemukan
          </h1>
          <p className="text-sm text-on-surface-variant leading-relaxed">
            Alamat yang Anda buka tidak tersedia di Fahinex POS. Gunakan tombol di bawah untuk kembali ke kasir atau laporan harian.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
          <Link
            href="/"
            className="flex-1 min-h-11 bg-primary hover:bg-primary-hover text-on-primary text-sm font-semibold rounded-xl px-4 py-2.5 inline-flex items-center justify-center gap-2 transition-colors"
          >
            <ArrowLeft size={16} aria-hidden="true" />
            <span>Kembali ke Kasir</span>
          </Link>
          <Link
            href="/pos/reports"
            className="flex-1 min-h-11 bg-surface-container-low hover:bg-surface-container-high text-on-surface border border-outline-variant text-sm font-semibold rounded-xl px-4 py-2.5 inline-flex items-center justify-center gap-2 transition-colors"
          >
            <BarChart3 size={16} aria-hidden="true" />
            <span>Laporan Harian</span>
          </Link>
        </div>
      </section>
    </main>
  );
}
