"use client";

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { AlertCircle, Award, Gift, Loader2, RefreshCw, Search, UserPlus, X } from 'lucide-react';
import {
  computeLoyaltySaleEffect,
  formatPhoneDisplay,
  normalizeIndonesianPhone,
  type LoyaltyCustomerRecord,
  type LoyaltyProgramConfig,
} from '@/lib/loyalty/whatsapp-receipt';

interface LoyaltyCustomerPickerProps {
  program: LoyaltyProgramConfig;
  selectedCustomer: LoyaltyCustomerRecord | null;
  onSelectCustomer: (customer: LoyaltyCustomerRecord | null) => void;
  redeemReward: boolean;
  onRedeemRewardChange: (redeem: boolean) => void;
  netBeforeReward: number;
  isOffline?: boolean;
  onToast?: (msg: string, type: 'success' | 'error' | 'info') => void;
}

const CUSTOMER_SEARCH_DEBOUNCE_MS = 300;
const MAX_SEGMENT_DOTS = 10;

/**
 * Sub-2-second optional Loyalty Stamp member lookup & inline enrollment widget for POS checkout.
 * Collapses to a single compact disclosure line matching `Tambahkan diskon +` when idle so
 * walk-in checkouts retain maximum vertical breathing room, and expands **in-flow** (never
 * clipped by `#payment-panel-container`'s `overflow-y-auto` or overlapping sibling sections).
 *
 * @param props.program - Active tenant loyalty stamp rules.
 * @param props.selectedCustomer - Currently attached loyalty member (or null for walk-in).
 * @param props.onSelectCustomer - Attach or detach callback.
 * @param props.redeemReward - Whether cashier toggled reward redemption on this sale.
 * @param props.onRedeemRewardChange - Toggle handler.
 * @param props.netBeforeReward - Cart total after manual discount, before loyalty reward.
 * @example
 * <LoyaltyCustomerPicker program={loyaltyProgram} selectedCustomer={member} ... />
 */
export default function LoyaltyCustomerPicker({
  program,
  selectedCustomer,
  onSelectCustomer,
  redeemReward,
  onRedeemRewardChange,
  netBeforeReward,
  isOffline = false,
  onToast,
}: LoyaltyCustomerPickerProps) {
  const inputId = useId();
  const quickNameId = useId();
  const listboxId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  const [expanded, setExpanded] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<LoyaltyCustomerRecord[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [retryTick, setRetryTick] = useState(0);
  const [enrolling, setEnrolling] = useState(false);
  const [quickName, setQuickName] = useState('');
  const [showEnrollForm, setShowEnrollForm] = useState(false);

  const openPicker = useCallback(() => {
    if (!program.enabled || isOffline || selectedCustomer) return;
    setExpanded(true);
    setSearchError('');
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [program.enabled, isOffline, selectedCustomer]);

  const closePicker = useCallback(() => {
    setExpanded(false);
    setShowEnrollForm(false);
    setSearchError('');
  }, []);

  // Alt+M expands and focuses loyalty member input directly from anywhere on the POS screen
  useEffect(() => {
    if (!program.enabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        openPicker();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [program.enabled, openPicker]);

  // Debounced member search (300ms) with explicit error state (never swallows 4xx/5xx)
  useEffect(() => {
    if (!expanded || isOffline || selectedCustomer) return;
    const trimmed = query.trim();
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setSearching(true);
      setSearchError('');
      try {
        const url = trimmed
          ? `/api/customers?search=${encodeURIComponent(trimmed)}&limit=8`
          : '/api/customers?limit=6';
        const res = await fetch(url, { signal: controller.signal, cache: 'no-store' });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setResults([]);
          setSearchError(data?.error?.message || 'Gagal memuat daftar member.');
          return;
        }
        setResults(Array.isArray(data.items) ? data.items : []);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setResults([]);
        setSearchError('Koneksi bermasalah saat mencari member.');
      } finally {
        setSearching(false);
      }
    }, trimmed ? CUSTOMER_SEARCH_DEBOUNCE_MS : 60);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, expanded, isOffline, selectedCustomer, retryTick]);

  const normalizedQueryPhone = useMemo(() => normalizeIndonesianPhone(query), [query]);

  const exactPhoneExists = useMemo(() => {
    if (!normalizedQueryPhone) return false;
    return results.some(r => r.phone_normalized === normalizedQueryPhone);
  }, [normalizedQueryPhone, results]);

  const handleQuickEnroll = useCallback(async () => {
    if (!normalizedQueryPhone || enrolling) return;
    setEnrolling(true);
    try {
      const res = await fetch('/api/customers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: normalizedQueryPhone,
          name: quickName.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.customer) {
        onSelectCustomer(data.customer as LoyaltyCustomerRecord);
        onRedeemRewardChange(false);
        setQuery('');
        setQuickName('');
        closePicker();
        onToast?.(`Member "${data.customer.name}" terdaftar & terpasang.`, 'success');
      } else if (res.status === 409 && data.customer) {
        onSelectCustomer(data.customer as LoyaltyCustomerRecord);
        onRedeemRewardChange(false);
        setQuery('');
        closePicker();
        onToast?.(`Member "${data.customer.name}" sudah terdaftar — langsung dipilih.`, 'info');
      } else {
        onToast?.(data.error?.message || 'Gagal mendaftarkan member baru.', 'error');
      }
    } catch {
      onToast?.('Koneksi bermasalah saat mendaftarkan member.', 'error');
    } finally {
      setEnrolling(false);
    }
  }, [normalizedQueryPhone, enrolling, quickName, onSelectCustomer, onRedeemRewardChange, closePicker, onToast]);

  const evaluation = useMemo(() => {
    if (!selectedCustomer) return null;
    return computeLoyaltySaleEffect({
      program,
      currentBalance: selectedCustomer.stamp_balance,
      netBeforeReward,
      redeemRequested: redeemReward,
    });
  }, [selectedCustomer, program, netBeforeReward, redeemReward]);

  if (!program.enabled) return null;

  // ── Attached Member State (Dense Enterprise Pill + Stamp Strip + Reward Toggle) ──
  if (selectedCustomer && evaluation) {
    const target = program.stamps_target;
    const current = selectedCustomer.stamp_balance;
    const filledAfter = Math.min(target, evaluation.nextStampBalance);
    const showDots = target <= MAX_SEGMENT_DOTS;

    return (
      <div
        id="pos-loyalty-attached"
        className="pos-payment-group rounded-lg border border-outline-variant bg-surface-dim p-2.5 flex flex-col gap-2 shrink-0"
      >
        <div className="flex items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-1.5 min-w-0">
            <Award size={14} className="text-signal-teal shrink-0" aria-hidden="true" />
            <span className="text-xs font-semibold text-on-surface truncate" title={selectedCustomer.name}>
              {selectedCustomer.name}
            </span>
            <span className="text-[0.6875rem] font-mono text-on-surface-variant shrink-0">
              {formatPhoneDisplay(selectedCustomer.phone_normalized || selectedCustomer.phone)}
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              onSelectCustomer(null);
              onRedeemRewardChange(false);
            }}
            aria-label="Lepas member dari transaksi"
            title="Lepas member"
            className="p-1 rounded text-on-surface-variant hover:text-error hover:bg-surface-container-high transition-colors cursor-pointer shrink-0"
          >
            <X size={13} aria-hidden="true" />
          </button>
        </div>

        {/* Visual Stamp Strip */}
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between gap-2 text-[0.6875rem]">
            <span className="font-mono font-semibold text-on-surface tabular-nums">
              {current}/{target} stempel
              {evaluation.stampsEarned > 0 && (
                <span className="text-success ml-1">(+{evaluation.stampsEarned})</span>
              )}
            </span>
            {evaluation.shortfallForStamp > 0 && !redeemReward && (
              <span className="text-on-surface-variant text-right leading-snug">
                +Rp {evaluation.shortfallForStamp.toLocaleString('id-ID')} lagi untuk +1 stempel
              </span>
            )}
          </div>

          {showDots ? (
            <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${target}, minmax(0, 1fr))` }} aria-hidden="true">
              {Array.from({ length: target }).map((_, idx) => {
                const isExisting = idx < Math.min(target, redeemReward ? Math.max(0, current - target) : current);
                const isIncoming = !isExisting && idx < filledAfter;
                return (
                  <span
                    key={idx}
                    className={`h-1.5 rounded-full transition-colors ${
                      isExisting
                        ? 'bg-primary'
                        : isIncoming
                        ? 'bg-success/80 ring-1 ring-success/50'
                        : 'bg-surface-container-highest'
                    }`}
                  />
                );
              })}
            </div>
          ) : (
            <div className="w-full h-1.5 rounded-full bg-surface-container-highest overflow-hidden" aria-hidden="true">
              <div
                className="h-full bg-primary transition-all"
                style={{ width: `${Math.min(100, Math.round((filledAfter / target) * 100))}%` }}
              />
            </div>
          )}
        </div>

        {/* Instant Reversible Reward Redemption Toggle */}
        {evaluation.canRedeem && (
          <button
            type="button"
            aria-pressed={redeemReward}
            onClick={() => onRedeemRewardChange(!redeemReward)}
            className={`w-full rounded-lg px-2.5 py-1.5 border text-xs font-semibold flex items-center justify-between gap-2 cursor-pointer transition-colors ${
              redeemReward
                ? 'bg-success-container text-on-success-container border-success/40'
                : 'bg-surface-container-low hover:bg-surface-container-high text-on-surface border-outline-variant'
            }`}
          >
            <span className="inline-flex items-center gap-1.5 min-w-0 text-left leading-snug">
              <Gift size={13} className="shrink-0" aria-hidden="true" />
              <span className="min-w-0">
                {redeemReward
                  ? `Hadiah dipakai (-Rp ${evaluation.rewardDiscount.toLocaleString('id-ID')})`
                  : `Tukar ${target} stempel (-Rp ${program.reward_discount_amount.toLocaleString('id-ID')})`}
              </span>
            </span>
            <span className="text-[0.6875rem] font-mono shrink-0">
              {redeemReward ? 'Aktif' : 'Tukar'}
            </span>
          </button>
        )}
      </div>
    );
  }

  // ── Collapsed 1-Line Disclosure (matches `Tambahkan diskon +` rhythm) ──
  if (!expanded) {
    return (
      <button
        id="pos-loyalty-disclosure-btn"
        type="button"
        disabled={isOffline}
        onClick={openPicker}
        aria-expanded={false}
        className="pos-payment-group pos-discount w-full flex items-center justify-between gap-2 text-xs font-medium text-on-surface-variant hover:text-on-surface transition-colors cursor-pointer shrink-0 disabled:opacity-55 disabled:cursor-not-allowed"
        title={isOffline ? 'Member hanya tersedia saat online' : 'Cari atau daftar member stempel (Alt+M)'}
      >
        <span className="inline-flex items-center gap-1.5 min-w-0">
          <Award size={13} className="shrink-0" aria-hidden="true" />
          <span className="truncate">{isOffline ? 'Member stempel (offline)' : 'Member stempel'}</span>
        </span>
        <span className="inline-flex items-center gap-2 shrink-0">
          {!isOffline && (
            <kbd className="pos-kbd-hint hidden sm:inline-block px-1 py-0.5 rounded bg-surface-container-high border border-outline-variant text-[0.625rem] font-mono text-on-surface-variant">
              Alt+M
            </kbd>
          )}
          <span className="text-sm leading-none">+</span>
        </span>
      </button>
    );
  }

  // ── Expanded In-Flow Lookup Panel (Zero Clipping, Zero Overlap) ──
  return (
    <div
      id="pos-loyalty-expanded-panel"
      className="pos-payment-group rounded-lg border border-outline bg-surface-container-low p-2.5 flex flex-col gap-2 shrink-0"
    >
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={inputId} className="text-xs font-semibold text-on-surface inline-flex items-center gap-1.5">
          <Award size={13} className="text-signal-teal shrink-0" aria-hidden="true" />
          <span>Member stempel</span>
        </label>
        <button
          type="button"
          onClick={closePicker}
          aria-label="Tutup pencarian member"
          className="p-0.5 rounded text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high cursor-pointer transition-colors"
        >
          <X size={14} aria-hidden="true" />
        </button>
      </div>

      <div className="relative">
        <Search
          size={13}
          className="absolute left-2.5 top-1/2 -translate-y-1/2 text-on-surface-variant pointer-events-none"
          aria-hidden="true"
        />
        <input
          ref={inputRef}
          id={inputId}
          name="loyalty_member_search"
          type="text"
          disabled={isOffline}
          role="combobox"
          aria-expanded={true}
          aria-controls={listboxId}
          aria-autocomplete="list"
          value={query}
          onChange={e => {
            setQuery(e.target.value);
            setShowEnrollForm(false);
          }}
          onKeyDown={e => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              closePicker();
            }
          }}
          placeholder="Cari HP / 4 digit akhir / nama..."
          className="w-full bg-surface-dim border border-outline-variant rounded-lg py-1.5 pl-8 pr-7 text-xs text-on-surface placeholder:text-on-surface-variant/60 focus:border-primary outline-none transition-colors disabled:opacity-55"
        />
        {searching && (
          <Loader2
            size={13}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 animate-spin text-on-surface-variant"
            aria-hidden="true"
          />
        )}
      </div>

      {/* Elevated In-Flow Results Container */}
      <div
        id={listboxId}
        role="listbox"
        aria-label="Hasil pencarian member"
        className="rounded-lg border border-outline-variant bg-surface-container-high/70 overflow-hidden max-h-36 overflow-y-auto"
      >
        {searchError ? (
          <div role="alert" className="p-2.5 flex items-start justify-between gap-2 text-xs text-error bg-error-container/25">
            <span className="inline-flex items-start gap-1.5 leading-snug">
              <AlertCircle size={13} className="shrink-0 mt-0.5" aria-hidden="true" />
              <span>{searchError}</span>
            </span>
            <button
              type="button"
              onClick={() => setRetryTick(t => t + 1)}
              className="px-2 py-1 rounded bg-surface-container-lowest border border-outline-variant text-[0.6875rem] font-semibold text-on-surface hover:bg-surface-container-high inline-flex items-center gap-1 shrink-0 cursor-pointer"
            >
              <RefreshCw size={11} aria-hidden="true" />
              <span>Coba lagi</span>
            </button>
          </div>
        ) : (
          <>
            {results.map(cust => (
              <button
                key={cust.id}
                type="button"
                role="option"
                aria-selected={false}
                onClick={() => {
                  onSelectCustomer(cust);
                  onRedeemRewardChange(false);
                  setQuery('');
                  closePicker();
                }}
                className="w-full px-3 py-2 text-left hover:bg-surface-container-highest transition-colors flex items-center justify-between gap-2 border-b border-outline-variant/50 last:border-b-0 cursor-pointer"
              >
                <div className="min-w-0 flex flex-col">
                  <span className="text-xs font-semibold text-on-surface truncate" title={cust.name}>{cust.name}</span>
                  <span className="text-[0.6875rem] font-mono text-on-surface-variant">
                    {formatPhoneDisplay(cust.phone_normalized || cust.phone)}
                  </span>
                </div>
                <span className="px-1.5 py-0.5 rounded bg-surface-container-lowest border border-outline-variant font-mono text-[0.6875rem] font-semibold text-on-surface shrink-0 tabular-nums">
                  {cust.stamp_balance}/{program.stamps_target}
                </span>
              </button>
            ))}

            {!searching && results.length === 0 && !normalizedQueryPhone && (
              <div className="px-3 py-2 text-[0.6875rem] text-on-surface-variant">
                Ketik nomor HP (contoh: 0812...) untuk cari atau daftar cepat.
              </div>
            )}

            {normalizedQueryPhone && !exactPhoneExists && (
              <div className="p-2 bg-surface-container-low border-t border-outline-variant/70">
                {!showEnrollForm ? (
                  <button
                    type="button"
                    onClick={() => setShowEnrollForm(true)}
                    className="w-full px-2.5 py-1.5 rounded-md bg-primary/15 hover:bg-primary/25 text-on-surface border border-primary/30 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <UserPlus size={13} aria-hidden="true" />
                    <span>Daftar Baru ({formatPhoneDisplay(normalizedQueryPhone)})</span>
                  </button>
                ) : (
                  <div className="flex flex-col gap-2">
                    <label htmlFor={quickNameId} className="text-[0.6875rem] font-medium text-on-surface-variant">
                      Nama member (opsional)
                    </label>
                    <input
                      id={quickNameId}
                      name="quick_enroll_member_name"
                      type="text"
                      value={quickName}
                      onChange={e => setQuickName(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleQuickEnroll();
                        }
                      }}
                      placeholder={`Default: Member ${normalizedQueryPhone.slice(-4)}`}
                      className="w-full bg-surface-dim border border-outline-variant rounded-md px-2.5 py-1.5 text-xs text-on-surface focus:border-primary outline-none"
                    />
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => setShowEnrollForm(false)}
                        className="px-2.5 py-1 rounded-md text-xs text-on-surface-variant hover:text-on-surface cursor-pointer"
                      >
                        Batal
                      </button>
                      <button
                        type="button"
                        disabled={enrolling}
                        onClick={() => void handleQuickEnroll()}
                        className="px-3 py-1 rounded-md bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        {enrolling && <Loader2 size={12} className="animate-spin" aria-hidden="true" />}
                        <span>Simpan &amp; Pasang</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
