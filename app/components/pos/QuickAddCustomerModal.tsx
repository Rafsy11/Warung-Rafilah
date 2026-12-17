"use client";

import React, { useState, useRef, useEffect, useCallback } from 'react';
import { Loader2, Minus, Plus, UserPlus } from 'lucide-react';
import type { Customer } from '@/components/pos/PaymentPanel';
import {
  CREDIT_LIMIT_DEFAULT_IDR,
  CREDIT_LIMIT_LARGE_STEP_IDR,
  CREDIT_LIMIT_PRESETS_IDR,
  CREDIT_LIMIT_STEP_IDR,
  formatCurrencyInput,
  parseCurrencyDigits,
  stepCurrencyAmount,
  stripNonDigits,
} from '@/lib/format-currency-input';
import ModalDialog from '@/components/ui/ModalDialog';

interface QuickAddCustomerModalProps {
  initialName: string;
  onSaved: (customer: Customer) => void;
  onClose: () => void;
}

/**
 * Quick Add Customer Modal — triggered from PaymentPanel when customer search
 * returns empty results during DEBT checkout.
 */
export default function QuickAddCustomerModal({ initialName, onSaved, onClose }: QuickAddCustomerModalProps) {
  const [name, setName]                     = useState(initialName);
  const [phone, setPhone]                   = useState('');
  const [creditLimitDigits, setCreditLimitDigits] = useState(String(CREDIT_LIMIT_DEFAULT_IDR));
  const [saving, setSaving]                 = useState(false);
  const [error, setError]                   = useState('');
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      if (nameRef.current) {
        nameRef.current.focus();
        nameRef.current.setSelectionRange(name.length, name.length);
      }
    }, 80);
    return () => clearTimeout(timer);
  }, [name.length]);

  const creditLimit = creditLimitDigits === ''
    ? CREDIT_LIMIT_DEFAULT_IDR
    : parseCurrencyDigits(creditLimitDigits);
  const canSubmit = name.trim().length > 0 && !saving;

  const handleStepCreditLimit = (direction: 1 | -1, step = CREDIT_LIMIT_STEP_IDR) => {
    const current = parseCurrencyDigits(creditLimitDigits);
    setCreditLimitDigits(String(stepCurrencyAmount(current, direction, step)));
  };

  const handleCreditLimitKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      handleStepCreditLimit(1, e.shiftKey ? CREDIT_LIMIT_LARGE_STEP_IDR : CREDIT_LIMIT_STEP_IDR);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      handleStepCreditLimit(-1, e.shiftKey ? CREDIT_LIMIT_LARGE_STEP_IDR : CREDIT_LIMIT_STEP_IDR);
    }
  };

  const handleSubmit = useCallback(async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;

    setSaving(true);
    setError('');

    try {
      const res = await fetch('/api/customers/quick-add', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          phone: phone.trim() || undefined,
          credit_limit: creditLimit,
        }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error || 'Gagal menyimpan pelanggan.');
        return;
      }

      const data = await res.json();
      onSaved(data.customer as Customer);
    } catch {
      setError('Koneksi bermasalah. Periksa server.');
    } finally {
      setSaving(false);
    }
  }, [canSubmit, name, phone, creditLimit, onSaved]);

  return (
    <ModalDialog
      id="quick-add-customer-dialog"
      open
      onClose={onClose}
      dismissible={!saving}
      title="Pelanggan Baru"
      subtitle="Daftarkan cepat untuk pencatatan bon"
      icon={<UserPlus size={18} aria-hidden="true" />}
      maxWidth="28rem"
      footer={
        <>
          <button
            id="btn-cancel-quick-add-customer"
            type="button"
            onClick={onClose}
            className="flex-1 bg-surface-container-highest hover:bg-surface-container-high border border-outline-variant text-on-surface text-xs font-semibold rounded-lg py-2.5 transition-colors cursor-pointer"
            disabled={saving}
          >
            Batal
          </button>
          <button
            id="btn-submit-quick-add-customer"
            type="submit"
            form="quick-add-customer-form"
            disabled={!canSubmit}
            className="flex-1 bg-primary hover:bg-primary-hover text-on-primary text-xs font-bold rounded-lg py-2.5 flex items-center justify-center gap-2 transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
          >
            {saving ? (
              <><Loader2 size={14} className="animate-spin" /> Menyimpan...</>
            ) : (
              'Simpan & Pilih'
            )}
          </button>
        </>
      }
    >
      <form id="quick-add-customer-form" onSubmit={handleSubmit} className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="input-quick-add-customer-name" className="text-xs font-semibold text-on-surface-variant">
            Nama Pelanggan <span className="text-error">*</span>
          </label>
          <input
            id="input-quick-add-customer-name"
            ref={nameRef}
            type="text"
            autoComplete="name"
            value={name}
            onChange={e => setName(e.target.value)}
            placeholder="Nama lengkap pelanggan"
            className="bg-surface-dim border border-outline-variant rounded-lg px-3 py-2.5 text-on-surface text-sm focus:border-primary outline-none transition-colors placeholder:text-on-surface-variant/40"
            disabled={saving}
            required
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="input-quick-add-customer-phone" className="text-xs font-semibold text-on-surface-variant">
            No. HP / WhatsApp <span className="font-normal text-on-surface-variant/70">(opsional)</span>
          </label>
          <input
            id="input-quick-add-customer-phone"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            value={phone}
            onChange={e => setPhone(e.target.value)}
            placeholder="0812xxxxxxxx"
            className="bg-surface-dim border border-outline-variant rounded-lg px-3 py-2.5 text-on-surface font-mono text-sm focus:border-primary outline-none transition-colors placeholder:text-on-surface-variant/40"
            disabled={saving}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="input-quick-add-customer-limit" className="text-xs font-semibold text-on-surface-variant">
            Limit Kredit <span className="font-normal text-on-surface-variant/70">(default Rp 500.000)</span>
          </label>
          <div className="flex items-stretch gap-1.5">
            <div className="relative flex-1 min-w-0">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant text-sm font-semibold select-none">
                Rp
              </span>
              <input
                id="input-quick-add-customer-limit"
                type="text"
                inputMode="numeric"
                value={formatCurrencyInput(creditLimitDigits)}
                onChange={e => setCreditLimitDigits(stripNonDigits(e.target.value))}
                onKeyDown={handleCreditLimitKeyDown}
                placeholder="500.000"
                className="w-full bg-surface-dim border border-outline-variant rounded-lg px-3 py-2.5 pl-10 text-on-surface font-mono text-sm font-bold tabular-nums focus:border-primary outline-none transition-colors placeholder:text-on-surface-variant/40"
                disabled={saving}
              />
            </div>
            <button
              type="button"
              onClick={() => handleStepCreditLimit(-1)}
              disabled={saving || parseCurrencyDigits(creditLimitDigits) <= 0}
              aria-label="Kurangi limit Rp 50.000"
              title="Kurangi Rp 50.000"
              className="w-10 shrink-0 rounded-lg bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-on-surface flex items-center justify-center transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Minus size={15} aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => handleStepCreditLimit(1)}
              disabled={saving}
              aria-label="Tambah limit Rp 50.000"
              title="Tambah Rp 50.000"
              className="w-10 shrink-0 rounded-lg bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-on-surface flex items-center justify-center transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Plus size={15} aria-hidden="true" />
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5 pt-0.5">
            {CREDIT_LIMIT_PRESETS_IDR.map(preset => {
              const isSelected = parseCurrencyDigits(creditLimitDigits) === preset.value && creditLimitDigits !== '';
              return (
                <button
                  key={preset.value}
                  type="button"
                  disabled={saving}
                  onClick={() => setCreditLimitDigits(String(preset.value))}
                  className={`px-2.5 py-1 rounded-md text-[0.6875rem] font-mono transition-colors cursor-pointer border ${
                    isSelected
                      ? 'bg-surface-container-highest border-outline text-on-surface font-semibold'
                      : 'bg-surface-dim border-outline-variant text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
        </div>

        {error && (
          <div id="quick-add-customer-error" role="alert" className="bg-error-container text-on-error-container text-xs rounded-lg px-3 py-2.5 border border-error/25">
            {error}
          </div>
        )}
      </form>
    </ModalDialog>
  );
}
