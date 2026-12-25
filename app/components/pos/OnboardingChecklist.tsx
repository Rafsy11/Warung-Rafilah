"use client";

import React from 'react';
import { CheckCircle2, Circle, Store, PackagePlus, Banknote, X, ArrowRight } from 'lucide-react';
import { DEFAULT_STORE_SETTINGS, type StoreSettings } from '@/lib/store-settings-types';

interface OnboardingChecklistProps {
  settings: StoreSettings;
  hasProducts: boolean;
  hasActiveSession: boolean;
  onOpenStoreSettings: () => void;
  onOpenProducts: () => void;
  onDismiss: () => void;
}

/**
 * Day-1 guided setup banner for new UMKM owners covering store identity,
 * first catalog product, and opening the first cashier shift.
 */
export default function OnboardingChecklist({
  settings,
  hasProducts,
  hasActiveSession,
  onOpenStoreSettings,
  onOpenProducts,
  onDismiss,
}: OnboardingChecklistProps) {
  const storeConfigured =
    settings.store_name.trim() !== '' &&
    settings.store_name.trim() !== DEFAULT_STORE_SETTINGS.store_name;

  const steps = [
    {
      id: 'store',
      label: 'Lengkapi Profil Toko',
      hint: 'Nama usaha, alamat, dan catatan struk',
      done: storeConfigured,
      icon: Store,
      actionLabel: 'Atur Toko',
      onAction: onOpenStoreSettings,
    },
    {
      id: 'product',
      label: 'Tambah Produk Pertama',
      hint: 'Isi katalog barang agar siap di-scan kasir',
      done: hasProducts,
      icon: PackagePlus,
      actionLabel: 'Kelola Produk',
      onAction: onOpenProducts,
    },
    {
      id: 'shift',
      label: 'Buka Shift & Transaksi',
      hint: 'Scan barang pertama di layar kasir',
      done: hasActiveSession,
      icon: Banknote,
      actionLabel: undefined,
      onAction: undefined,
    },
  ] as const;

  const completedCount = steps.filter(s => s.done).length;
  if (settings.onboarding_dismissed || completedCount === steps.length) {
    return null;
  }

  return (
    <section
      id="umkm-onboarding-checklist"
      aria-label="Panduan Mulai Cepat UMKM"
      className="bg-surface-container-low border border-outline-variant rounded-xl p-3 sm:p-3.5 shrink-0 flex flex-col gap-2.5"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="px-2 py-0.5 rounded-md bg-primary-container text-on-primary-container text-[0.6875rem] font-mono font-bold shrink-0">
            {completedCount}/{steps.length}
          </span>
          <h2 className="font-heading text-xs sm:text-sm font-bold text-on-surface truncate" title="Panduan Mulai Cepat — Siapkan Toko Anda">
            Panduan Mulai Cepat — Siapkan Toko Anda
          </h2>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Sembunyikan panduan mulai cepat"
          title="Sembunyikan panduan"
          className="p-1.5 rounded-lg text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high transition-colors cursor-pointer shrink-0"
        >
          <X size={15} aria-hidden="true" />
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
        {steps.map(step => {
          const StepIcon = step.icon;
          return (
            <div
              key={step.id}
              className={`flex items-center justify-between gap-2.5 p-2.5 rounded-lg border transition-colors ${
                step.done
                  ? 'bg-surface-container-lowest/60 border-success/30 text-on-surface-variant'
                  : 'bg-surface-container-lowest border-outline-variant text-on-surface'
              }`}
            >
              <div className="flex items-start gap-2 min-w-0">
                {step.done ? (
                  <CheckCircle2 size={16} className="text-success shrink-0 mt-0.5" aria-hidden="true" />
                ) : (
                  <Circle size={16} className="text-on-surface-variant/60 shrink-0 mt-0.5" aria-hidden="true" />
                )}
                <div className="min-w-0">
                  <div className={`text-xs font-semibold flex items-center gap-1.5 min-w-0 ${step.done ? 'line-through opacity-75' : ''}`}>
                    <StepIcon size={13} className="text-primary shrink-0" aria-hidden="true" />
                    <span className="min-w-0 truncate" title={step.label}>{step.label}</span>
                  </div>
                  <p className="text-[0.6875rem] text-on-surface-variant leading-snug mt-0.5">
                    {step.hint}
                  </p>
                </div>
              </div>
              {!step.done && step.onAction && step.actionLabel && (
                <button
                  type="button"
                  onClick={step.onAction}
                  className="px-2.5 py-1.5 rounded-md bg-primary-container hover:bg-primary text-on-primary-container hover:text-on-primary text-[0.6875rem] font-semibold transition-colors cursor-pointer flex items-center gap-1 shrink-0"
                >
                  <span>{step.actionLabel}</span>
                  <ArrowRight size={12} aria-hidden="true" />
                </button>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
