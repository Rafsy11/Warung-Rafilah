"use client";

import { useDeferredEffect } from '@/lib/useDeferredEffect';
import type { Discount } from '@/types/api';
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Banknote, QrCode, MonitorSmartphone, Coins, Landmark, X, Tag } from 'lucide-react';
import ModalDialog from '@/components/ui/ModalDialog';
import LoyaltyCustomerPicker from '@/components/pos/LoyaltyCustomerPicker';
import { useStoreSettings } from '@/components/providers/StoreSettingsProvider';
import { formatTaxRateLabel, type OrderTaxResult } from '@/lib/pos/tax';
import { sanitizeNumericFieldInput } from '@/lib/pos/product-input-validation';
import { computeGlobalDiscountAmount, formatDiscountBadgeText } from '@/lib/pos/discounts';
import type { LoyaltyCustomerRecord, LoyaltyProgramConfig } from '@/lib/loyalty/whatsapp-receipt';
import type { MemberBenefitRecord, MemberBenefitsEffect } from '@/lib/loyalty/benefits';

export type PaymentMethod = 'CASH' | 'QRIS' | 'TRANSFER' | 'SPLIT';

type PaymentPanelProps = {
  warungTotal: number;
  discount:    number;
  onDiscountChange: (discount: number) => void;
  grandTotal:  number;
  onPay:       (method: PaymentMethod, received: number, splitCash?: number, splitQris?: number) => void;
  paying:      boolean;
  isOffline?:  boolean;
  activeDiscounts?: Discount[];
  appliedGlobalDiscountId?: string | null;
  onSelectGlobalDiscount?: (discountId: string | null) => void;
  loyaltyProgram?: LoyaltyProgramConfig;
  selectedCustomer?: LoyaltyCustomerRecord | null;
  onSelectCustomer?: (customer: LoyaltyCustomerRecord | null) => void;
  redeemLoyaltyReward?: boolean;
  onRedeemLoyaltyRewardChange?: (redeem: boolean) => void;
  loyaltyRewardDiscount?: number;
  stampRewardDiscount?: number;
  activeMemberBenefits?: MemberBenefitRecord[];
  redeemCashback?: boolean;
  onRedeemCashbackChange?: (redeem: boolean) => void;
  selectedFreeBenefitIds?: string[];
  onToggleFreeBenefit?: (benefitId: string) => void;
  memberBenefitSummary?: MemberBenefitsEffect | null;
  taxSummary?: OrderTaxResult;
  onToast?: (msg: string, type: 'success' | 'error' | 'info') => void;
  isMobileDrawer?: boolean;
  onCloseMobileDrawer?: () => void;
  shortcutsEnabled?: boolean;
};


/** Round up to nearest denomination ceiling for quick-cash presets */
function quickCashOptions(total: number): number[] {
  if (total <= 0) return [5_000, 10_000, 20_000, 50_000, 100_000, 200_000];
  const options = new Set<number>();
  // Exact amount
  options.add(total);
  // Round up to next 1k, 2k, 5k, 10k, 50k, 100k
  const thresholds = [1_000, 2_000, 5_000, 10_000, 20_000, 50_000, 100_000, 200_000, 500_000, 1_000_000];
  for (const t of thresholds) {
    const rounded = Math.ceil(total / t) * t;
    if (rounded >= total) options.add(rounded);
  }
  return Array.from(options).sort((a, b) => a - b).slice(0, 6);
}

export default function PaymentPanel({
  warungTotal,
  discount,
  onDiscountChange,
  grandTotal,
  onPay,
  paying,
  isOffline = false,
  activeDiscounts,
  appliedGlobalDiscountId = null,
  onSelectGlobalDiscount,
  loyaltyProgram,
  selectedCustomer = null,
  onSelectCustomer,
  redeemLoyaltyReward = false,
  onRedeemLoyaltyRewardChange,
  loyaltyRewardDiscount = 0,
  stampRewardDiscount,
  activeMemberBenefits = [],
  redeemCashback = false,
  onRedeemCashbackChange,
  selectedFreeBenefitIds = [],
  onToggleFreeBenefit,
  memberBenefitSummary = null,
  taxSummary,
  onToast,
  isMobileDrawer,
  onCloseMobileDrawer,
  shortcutsEnabled = true,
}: PaymentPanelProps) {

  const { settings: storeSettings } = useStoreSettings();
  const splitEnabled = storeSettings.split_payment_enabled;
  const transferEnabled = storeSettings.transfer_payment_enabled;

  const [method, setMethod]     = useState<PaymentMethod>('CASH');
  const [received, setReceived]   = useState(0);
  const [qrisReceived, setQrisReceived] = useState(0);
  const [splitCashAmount, setSplitCashAmount] = useState(0);
  const [splitQrisAmount, setSplitQrisAmount] = useState(0);

  const [discountInputVal, setDiscountInputVal] = useState('');

  // Auto-reset active payment method if store owner disables it in Settings or network goes offline
  useDeferredEffect(() => {
    if (
      (isOffline && method !== 'CASH') ||
      (method === 'SPLIT' && !splitEnabled) ||
      (method === 'TRANSFER' && !transferEnabled)
    ) {
      setMethod('CASH');
    }
  }, [isOffline, method, splitEnabled, transferEnabled]);

  // Sync discountInputVal with discount prop
  useDeferredEffect(() => {
    if (discount === 0) {
      setDiscountInputVal('');
    } else {
      setDiscountInputVal(discount.toLocaleString('id-ID'));
    }
  }, [discount]);

  const handleDiscountInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const res = sanitizeNumericFieldInput(e.target.value, {
      kind: 'currency',
      previousValue: discount > 0 ? String(discount) : '',
    });
    if (res.warning) {
      onToast?.(res.warning, 'info');
      return;
    }
    const val = Number(res.digits) || 0;
    const clampedVal = Math.min(warungTotal, val);
    onDiscountChange(clampedVal);
  };

  const handleApplyPresetNominal = (amount: number) => {
    onDiscountChange(Math.min(warungTotal, amount));
  };

  const handleApplyPresetPercent = (percent: number) => {
    const d = Math.round((warungTotal * percent) / 100);
    onDiscountChange(Math.min(warungTotal, d));
  };

  const handleClearDiscount = () => {
    onDiscountChange(0);
  };

  const change   = received - grandTotal;

  const canPay = warungTotal > 0 && !paying && (
    (!isOffline && method === 'QRIS' && (qrisReceived === 0 || qrisReceived >= grandTotal)) ||
    (!isOffline && method === 'TRANSFER' && transferEnabled && grandTotal > 0) ||
    (method === 'CASH' && received >= grandTotal) ||
    (!isOffline && method === 'SPLIT' && splitEnabled && grandTotal > 0 && splitCashAmount > 0 && splitQrisAmount > 0 && (splitCashAmount + splitQrisAmount) === grandTotal)
  );
  const presets  = useMemo(() => quickCashOptions(grandTotal), [grandTotal]);

  const availableMethods = useMemo(() => {
    const list: Array<{ id: PaymentMethod; label: string; icon: React.ReactNode }> = [
      { id: 'CASH', label: 'Tunai', icon: <Banknote size={14} aria-hidden="true" /> },
      { id: 'QRIS', label: 'QRIS', icon: <QrCode size={14} aria-hidden="true" /> },
    ];
    if (transferEnabled) {
      list.push({ id: 'TRANSFER', label: 'Transfer / EDC', icon: <Landmark size={14} aria-hidden="true" /> });
    }
    if (splitEnabled) {
      list.push({ id: 'SPLIT', label: 'Split', icon: <Coins size={14} aria-hidden="true" /> });
    }
    return list;
  }, [splitEnabled, transferEnabled]);

  useDeferredEffect(() => {
    if (method === 'SPLIT') {
      setSplitCashAmount(0);
      setSplitQrisAmount(grandTotal);
    }
  }, [method, grandTotal]);

  // Reset payment state when cart clears
  useEffect(() => {
    if (grandTotal === 0) {
      const timer = setTimeout(() => {
        setReceived(0);
        setQrisReceived(0);
      }, 0);
      return () => clearTimeout(timer);
    }
  }, [grandTotal]);

  const handlePay = useCallback(() => {
    if (!canPay) return;
    if (method === 'SPLIT') {
      onPay(method, splitCashAmount, splitCashAmount, splitQrisAmount);
    } else if (method === 'TRANSFER') {
      onPay(method, grandTotal);
    } else if (method === 'QRIS') {
      const finalQrisVal = qrisReceived > 0 ? qrisReceived : grandTotal;
      onPay(method, finalQrisVal);
    } else {
      onPay(method, received);
    }
    setReceived(0);
    setQrisReceived(0);
    setSplitCashAmount(0);
    setSplitQrisAmount(0);
  }, [canPay, method, received, qrisReceived, grandTotal, splitCashAmount, splitQrisAmount, onPay]);

  // Listen to Enter key for quick payment submission
  useEffect(() => {
    if (!shortcutsEnabled) return;
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.key !== 'Enter' || e.isComposing) return;
      if (!canPay) return;
      if (document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')) return;

      const activeElement = document.activeElement as HTMLElement | null;
      if (activeElement) {
        const tag = activeElement.tagName;
        if (tag === 'INPUT') {
          if (activeElement.getAttribute('data-received-input') === 'true') {
            e.preventDefault();
            handlePay();
          }
          return;
        }
        if (
          tag === 'BUTTON' ||
          tag === 'SELECT' ||
          tag === 'TEXTAREA' ||
          tag === 'A' ||
          tag === 'SUMMARY' ||
          activeElement.isContentEditable
        ) {
          return;
        }
      }

      e.preventDefault();
      handlePay();
    };

    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [shortcutsEnabled, canPay, handlePay]);

  useEffect(() => {
    if (!shortcutsEnabled) return;
    const onSelectCash = () => {
      setMethod('CASH');
      setTimeout(() => {
        const inp = document.querySelector('[data-received-input="true"]') as HTMLInputElement;
        inp?.focus();
        inp?.select();
      }, 50);
    };
    const onSelectQris = () => setMethod('QRIS');
    const onSelectSplit = () => {
      if (!splitEnabled) return;
      setMethod('SPLIT');
      setTimeout(() => {
        const inp = document.querySelector('[data-received-input="true"]') as HTMLInputElement;
        inp?.focus();
        inp?.select();
      }, 50);
    };
    const onSelectTransfer = () => {
      if (!transferEnabled) return;
      setMethod('TRANSFER');
    };
    const onFocusPayment = () => {
      const inp = document.querySelector('[data-received-input="true"]') as HTMLInputElement;
      if (inp && (method === 'CASH' || method === 'SPLIT')) {
        inp.focus();
        inp.select();
      }
    };
    const onTriggerPay = () => {
      if (canPay) {
        handlePay();
      }
    };
    const onExactCash = () => {
      if (warungTotal <= 0 || paying) return;
      setMethod('CASH');
      setReceived(grandTotal);
      onPay('CASH', grandTotal);
    };

    window.addEventListener('hotkey-pay-cash', onSelectCash);
    window.addEventListener('hotkey-pay-qris', onSelectQris);
    window.addEventListener('hotkey-pay-split', onSelectSplit);
    window.addEventListener('hotkey-pay-transfer', onSelectTransfer);
    window.addEventListener('hotkey-focus-payment', onFocusPayment);
    window.addEventListener('hotkey-trigger-pay', onTriggerPay);
    window.addEventListener('hotkey-pay-exact-cash', onExactCash);

    return () => {
      window.removeEventListener('hotkey-pay-cash', onSelectCash);
      window.removeEventListener('hotkey-pay-qris', onSelectQris);
      window.removeEventListener('hotkey-pay-split', onSelectSplit);
      window.removeEventListener('hotkey-pay-transfer', onSelectTransfer);
      window.removeEventListener('hotkey-focus-payment', onFocusPayment);
      window.removeEventListener('hotkey-trigger-pay', onTriggerPay);
      window.removeEventListener('hotkey-pay-exact-cash', onExactCash);
    };
  }, [shortcutsEnabled, method, canPay, handlePay, warungTotal, grandTotal, paying, onPay, splitEnabled, transferEnabled]);

  const panelContent = (
    <aside id="payment-panel-sidebar" aria-label="Panel Pembayaran dan Kasir" className={`w-full shrink-0 flex flex-col ${isMobileDrawer ? '' : 'h-full overflow-hidden border border-outline-variant p-3 sm:p-4 rounded-xl'} bg-surface-container-lowest transition-colors duration-150`}>
      <div id="payment-panel-container" className="flex-1 flex flex-col gap-2.5 overflow-y-auto pr-0.5 no-scrollbar">


        {/* ── Totals Card ─────────────────────────────────────────────────── */}
        <section id="payment-totals-card" aria-label="Ringkasan Total Harga" className="pos-payment-total flex flex-col gap-1 shrink-0">
          {discount > 0 && (
            <div className="flex justify-between items-center text-xs border-b border-outline-variant/30 pb-1">
              <span className="text-error font-medium">Diskon</span>
              <span className="font-mono font-semibold text-error">- Rp {discount.toLocaleString('id-ID')}</span>
            </div>
          )}
          {(() => {
            const memberDisc = memberBenefitSummary?.memberDiscountAmount ?? 0;
            const cbRedeemed = memberBenefitSummary?.cashbackRedeemed ?? 0;
            const effectiveStampDisc =
              stampRewardDiscount !== undefined
                ? stampRewardDiscount
                : Math.max(0, loyaltyRewardDiscount - memberDisc - cbRedeemed);
            return (
              <>
                {effectiveStampDisc > 0 && (
                  <div className="flex justify-between items-center text-xs border-b border-outline-variant/30 pb-1">
                    <span className="text-success font-medium">Reward stempel</span>
                    <span className="font-mono font-semibold text-success">- Rp {effectiveStampDisc.toLocaleString('id-ID')}</span>
                  </div>
                )}
                {memberDisc > 0 && (
                  <div className="flex justify-between items-center text-xs border-b border-outline-variant/30 pb-1">
                    <span className="text-primary font-medium">Diskon member</span>
                    <span className="font-mono font-semibold text-primary">- Rp {memberDisc.toLocaleString('id-ID')}</span>
                  </div>
                )}
                {cbRedeemed > 0 && (
                  <div className="flex justify-between items-center text-xs border-b border-outline-variant/30 pb-1">
                    <span className="text-success font-medium">Pakai cashback</span>
                    <span className="font-mono font-semibold text-success">- Rp {cbRedeemed.toLocaleString('id-ID')}</span>
                  </div>
                )}
                {(memberBenefitSummary?.freeItems.length ?? 0) > 0 && (
                  <div className="flex justify-between items-center text-xs border-b border-outline-variant/30 pb-1 gap-2">
                    <span className="text-success font-medium truncate">
                      Gratis: {memberBenefitSummary!.freeItems.map(fi => `${fi.qty}x ${fi.product_name}`).join(', ')}
                    </span>
                    <span className="font-mono font-semibold text-success shrink-0">Rp 0</span>
                  </div>
                )}
              </>
            );
          })()}
          {taxSummary?.taxEnabled && taxSummary.taxAmount > 0 && (
            <div className="flex justify-between items-center text-xs border-b border-outline-variant/30 pb-1">
              <span className="text-on-surface-variant font-medium">
                {taxSummary.taxLabel} {formatTaxRateLabel(taxSummary.taxRatePct)}
                {taxSummary.taxInclusive ? ' (Termasuk)' : ''}
              </span>
              <span className="font-mono font-semibold text-on-surface tabular-nums">
                {taxSummary.taxInclusive ? '' : '+ '}Rp {taxSummary.taxAmount.toLocaleString('id-ID')}
              </span>
            </div>
          )}
          <div className="pt-0.5 flex justify-between items-center">
            <span className="text-xs text-on-surface-variant font-medium">Total bayar</span>
            <output id="grand-total-output" aria-live="polite" className="font-mono text-2xl text-on-surface font-bold tracking-tight tabular-nums">
              {grandTotal > 0 ? `Rp ${grandTotal.toLocaleString('id-ID')}` : 'Rp 0'}
            </output>
          </div>
        </section>

        {/* ── Loyalty Stamp & Member Benefits Picker (Optional, Non-Blocking) ─── */}
        {loyaltyProgram && onSelectCustomer && onRedeemLoyaltyRewardChange && (
          <LoyaltyCustomerPicker
            program={loyaltyProgram}
            selectedCustomer={selectedCustomer}
            onSelectCustomer={onSelectCustomer}
            redeemReward={redeemLoyaltyReward}
            onRedeemRewardChange={onRedeemLoyaltyRewardChange}
            netBeforeReward={Math.max(0, warungTotal - discount)}
            activeMemberBenefits={activeMemberBenefits}
            redeemCashback={isOffline ? false : redeemCashback}
            onRedeemCashbackChange={isOffline ? undefined : onRedeemCashbackChange}
            selectedFreeBenefitIds={isOffline ? [] : selectedFreeBenefitIds}
            onToggleFreeBenefit={isOffline ? undefined : onToggleFreeBenefit}
            memberBenefitSummary={memberBenefitSummary}
            isOffline={isOffline}
            onToast={onToast}
          />
        )}
        {isOffline && selectedCustomer && (
          <p
            role="status"
            className="text-[0.6875rem] text-warning bg-warning-container/40 border border-warning/30 rounded-lg px-2.5 py-1.5 leading-snug shrink-0"
          >
            Penukaran cashback &amp; bonus gratis memerlukan koneksi online.
          </p>
        )}

        {/* ── Discount Panel ───────────────────────────────────────────────── */}
        <details className="group pos-payment-group pos-discount shrink-0">
          <summary className="pos-discount-summary">
            <span>{discount > 0 ? 'Diskon diterapkan' : 'Tambahkan diskon'}</span>
            <span>
              {discount > 0 ? (
                `Rp ${discount.toLocaleString('id-ID')}`
              ) : (
                <>
                  <span className="group-open:hidden" aria-hidden="true">+</span>
                  <span className="hidden group-open:inline" aria-hidden="true">−</span>
                </>
              )}
            </span>
          </summary>
          
          <div className="relative">
            <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-on-surface-variant text-xs font-medium">Rp</span>
            <input
              id="input-discount"
              name="discount_amount"
              aria-label="Diskon dalam rupiah"
              inputMode="numeric"
              type="text"
              value={discountInputVal}
              onChange={handleDiscountInputChange}
              placeholder="0"
              className="w-full bg-surface-container-low border border-outline-variant rounded-lg py-1 pl-8 pr-7 text-on-surface font-mono font-semibold text-xs focus:border-primary focus:outline-none transition-colors"
            />
            {discount > 0 && (
              <button
                type="button"
                onClick={handleClearDiscount}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-on-surface-variant hover:text-error transition-colors cursor-pointer"
                title="Hapus diskon"
              >
                <X size={14} />
              </button>
            )}
          </div>

          {/* Quick discount preset buttons */}
          <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5">
            <button
              type="button"
              onClick={() => handleApplyPresetNominal(2000)}
              className="bg-surface-container-low hover:bg-surface-container-high border border-outline-variant text-on-surface rounded-lg py-1.5 cursor-pointer text-xs font-medium text-center"
            >
              2k
            </button>
            <button
              type="button"
              onClick={() => handleApplyPresetNominal(5000)}
              className="bg-surface-container-low hover:bg-surface-container-high border border-outline-variant text-on-surface rounded-lg py-1.5 cursor-pointer text-xs font-medium text-center"
            >
              5k
            </button>
            <button
              type="button"
              onClick={() => handleApplyPresetNominal(10000)}
              className="bg-surface-container-low hover:bg-surface-container-high border border-outline-variant text-on-surface rounded-lg py-1.5 cursor-pointer text-xs font-medium text-center"
            >
              10k
            </button>
            <button
              type="button"
              onClick={() => handleApplyPresetPercent(5)}
              className="bg-surface-container-low hover:bg-surface-container-high border border-outline-variant text-on-surface rounded-lg py-1.5 cursor-pointer text-xs font-medium text-center"
            >
              5%
            </button>
            <button
              type="button"
              onClick={() => handleApplyPresetPercent(10)}
              className="bg-surface-container-low hover:bg-surface-container-high border border-outline-variant text-on-surface rounded-lg py-1.5 cursor-pointer text-xs font-medium text-center"
            >
              10%
            </button>
          </div>

          {/* Active Promo Pills */}
          {(() => {
            const globalPromos = (activeDiscounts || []).filter(
              (d) => d.discount_type === 'global'
            );
            if (globalPromos.length === 0) return null;
            return (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {globalPromos.map((d) => {
                  const computed = computeGlobalDiscountAmount(d, warungTotal);
                  const meetsMin = computed > 0;
                  const isSelected = appliedGlobalDiscountId === d.id;
                  const badgeText = formatDiscountBadgeText(d);
                  return (
                    <button
                      key={d.id}
                      type="button"
                      disabled={!meetsMin}
                      aria-pressed={isSelected}
                      onClick={() => {
                        if (onSelectGlobalDiscount) {
                          onSelectGlobalDiscount(isSelected ? null : d.id);
                          return;
                        }
                        if (d.value_type === 'percentage') {
                          handleApplyPresetPercent(Number(d.discount_value));
                        } else {
                          handleApplyPresetNominal(Number(d.discount_value));
                        }
                      }}
                      title={
                        meetsMin
                          ? `${badgeText} · Hemat Rp ${computed.toLocaleString('id-ID')}`
                          : `Belum memenuhi minimum belanja Rp ${Number(d.min_purchase_amount || 0).toLocaleString('id-ID')}`
                      }
                      className={`max-w-full text-[0.6875rem] font-medium px-2 py-1 rounded-md border inline-flex items-center gap-1 ${
                        isSelected
                          ? 'bg-primary text-on-primary border-primary'
                          : meetsMin
                            ? 'bg-primary-container text-on-primary-container border-signal-teal/30 hover:border-signal-teal cursor-pointer'
                            : 'bg-surface-container-low border-outline-variant text-on-surface-variant/50 cursor-not-allowed'
                      }`}
                    >
                      <Tag size={11} className="shrink-0" aria-hidden="true" />
                      <span className="min-w-0 truncate">{badgeText}</span>
                    </button>
                  );
                })}
              </div>
            );
          })()}
        </details>

        {/* ── Payment Method ───────────────────────────────────────────────── */}
        <div className="pos-payment-group flex flex-col gap-1.5 shrink-0">
          <div className="flex items-center justify-between gap-2 text-xs font-medium text-on-surface-variant">
            <span>Metode pembayaran</span>
            {isOffline && (
              <span className="px-1.5 py-0.5 rounded bg-warning-container text-on-warning-container border border-warning/30 text-[0.625rem] font-semibold">
                Mode Offline · Tunai saja
              </span>
            )}
          </div>
          <div className={`grid gap-1.5 ${availableMethods.length === 3 ? 'grid-cols-3' : 'grid-cols-2'}`}>
            {availableMethods.map(item => {
              const disabledOffline = isOffline && item.id !== 'CASH';
              return (
                <button
                  key={item.id}
                  type="button"
                  disabled={disabledOffline}
                  aria-pressed={method === item.id}
                  title={disabledOffline ? 'Memerlukan koneksi internet' : item.label}
                  onClick={() => {
                    if (!disabledOffline) setMethod(item.id);
                  }}
                  className={`border rounded-lg py-1.5 px-1.5 xl:px-2.5 flex items-center justify-center gap-1 xl:gap-1.5 text-[11px] xl:text-xs min-w-0 transition-colors ${
                    disabledOffline
                      ? 'bg-surface-dim border-outline-variant/60 text-on-surface-variant/45 opacity-55 cursor-not-allowed'
                      : method === item.id
                      ? 'bg-surface-container-high text-on-surface border-outline font-semibold cursor-pointer'
                      : 'bg-surface-dim border-outline-variant text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface font-medium cursor-pointer'
                  }`}
                >
                  <span className="shrink-0 inline-flex">{item.icon}</span>
                  <span className="whitespace-nowrap">{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* ── QRIS Input & Overpayment (Collapsed by default for clean counter UX) ── */}
        {method === 'QRIS' && (
          <details className="pos-payment-group pos-discount shrink-0">
            <summary className="pos-discount-summary">
              <span>{qrisReceived > grandTotal ? 'Lebih Bayar QRIS' : 'Opsi Lebih Bayar / Kembalian'}</span>
              <span>{qrisReceived > grandTotal ? `+Rp ${(qrisReceived - grandTotal).toLocaleString('id-ID')}` : '+'}</span>
            </summary>

            <div className="flex flex-col gap-2 pt-1">
              <div className="relative">
                <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-on-surface-variant text-xs font-medium">Rp</span>
                <input
                  id="input-qris-received"
                  name="qris_received_amount"
                  aria-label="Nominal pembayaran QRIS"
                  inputMode="numeric"
                  type="text"
                  data-received-input="true"
                  value={qrisReceived ? qrisReceived.toLocaleString('id-ID') : ''}
                  onChange={e => {
                    const res = sanitizeNumericFieldInput(e.target.value, {
                      kind: 'currency',
                      previousValue: qrisReceived > 0 ? String(qrisReceived) : '',
                    });
                    if (res.warning) {
                      onToast?.(res.warning, 'info');
                      return;
                    }
                    setQrisReceived(Number(res.digits) || 0);
                  }}
                  placeholder={grandTotal.toLocaleString('id-ID')}
                  className="w-full bg-surface-container-low border border-outline-variant rounded-lg py-1.5 pl-8 pr-3 text-on-surface font-mono font-bold text-xs focus:border-primary focus:outline-none transition-colors"
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                <button
                  type="button"
                  onClick={() => setQrisReceived(grandTotal)}
                  className="bg-surface-container-low hover:bg-surface-container-high border border-outline-variant text-on-surface rounded-lg py-1.5 cursor-pointer text-xs font-bold text-center"
                >
                  Pas
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const base = qrisReceived > 0 ? qrisReceived : grandTotal;
                    setQrisReceived(base + 2000);
                  }}
                  className="bg-surface-container-low hover:bg-surface-container-high border border-outline-variant text-on-surface rounded-lg py-1.5 cursor-pointer text-xs font-medium text-center"
                >
                  +2k
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const base = qrisReceived > 0 ? qrisReceived : grandTotal;
                    setQrisReceived(base + 5000);
                  }}
                  className="bg-surface-container-low hover:bg-surface-container-high border border-outline-variant text-on-surface rounded-lg py-1.5 cursor-pointer text-xs font-medium text-center"
                >
                  +5k
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const base = qrisReceived > 0 ? qrisReceived : grandTotal;
                    setQrisReceived(base + 10000);
                  }}
                  className="bg-surface-container-low hover:bg-surface-container-high border border-outline-variant text-on-surface rounded-lg py-1.5 cursor-pointer text-xs font-medium text-center"
                >
                  +10k
                </button>
              </div>

              {qrisReceived > grandTotal && (
                <div className="bg-success-container border border-success/30 rounded-lg p-2.5 flex flex-col gap-0.5">
                  <div className="flex justify-between items-center">
                    <span className="text-xs font-semibold text-on-success-container inline-flex items-center gap-1">
                      <Banknote size={13} aria-hidden="true" />
                      Kembalian tunai
                    </span>
                    <span className="font-mono text-sm font-bold text-success tabular-nums">
                      Rp {(qrisReceived - grandTotal).toLocaleString('id-ID')}
                    </span>
                  </div>
                  <span className="text-[0.6875rem] text-on-success-container font-medium">
                    Serahkan Rp {(qrisReceived - grandTotal).toLocaleString('id-ID')} uang tunai dari laci kasir ke pelanggan.
                  </span>
                </div>
              )}
            </div>
          </details>
        )}

        {/* ── Cash Input (only when CASH method selected) ──────────────────── */}
        {method === 'CASH' && (
          <div className="pos-payment-group flex flex-col gap-1.5 shrink-0">
            <label htmlFor="cash-received-input" className="text-xs font-medium text-on-surface-variant">
              Uang diterima
            </label>

            <div className="relative">
              <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-on-surface-variant text-xs font-medium">Rp</span>
              <input
                id="cash-received-input"
                name="cash_received_amount"
                type="text"
                data-received-input="true"
                value={received ? received.toLocaleString('id-ID') : ''}
                aria-label="Uang tunai diterima"
                inputMode="numeric"
                enterKeyHint="done"
                onChange={e => {
                  const res = sanitizeNumericFieldInput(e.target.value, {
                    kind: 'currency',
                    previousValue: received > 0 ? String(received) : '',
                  });
                  if (res.warning) {
                    onToast?.(res.warning, 'info');
                    return;
                  }
                  setReceived(Number(res.digits) || 0);
                }}
                placeholder="0"
                className="w-full bg-surface-dim border border-outline-variant rounded-lg py-1 pl-8 pr-3 text-on-surface font-mono font-semibold text-xs focus:border-primary focus:outline-none transition-colors"
              />
            </div>

            {/* Quick cash presets */}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
              {presets.map(amount => (
                <button
                  key={amount}
                  type="button"
                  onClick={() => setReceived(amount)}
                  className={`rounded-md py-1.5 text-xs font-medium transition-colors border text-center cursor-pointer ${
                    received === amount
                      ? 'bg-surface-container-highest text-on-surface border-outline font-semibold'
                      : 'bg-surface-dim hover:bg-surface-container-high border-outline-variant text-on-surface'
                  }`}
                >
                  {amount === grandTotal
                    ? 'Uang Pas'
                    : amount >= 1_000_000
                    ? `${amount / 1_000_000}jt`
                    : `${amount / 1_000}k`}
                </button>
              ))}
            </div>

            {/* Kembalian Display */}
            <div className="flex justify-between items-center border-t border-outline-variant/60 pt-2 mt-1">
              <span className="text-xs text-on-surface-variant font-medium">Kembalian</span>
              <span className={`font-mono text-sm font-semibold tabular-nums ${
                received > 0 && change > 0
                  ? 'text-success'
                  : received > 0 && change < 0
                  ? 'text-error'
                  : 'text-on-surface-variant'
              }`}>
                {received > 0 ? `Rp ${Math.max(0, change).toLocaleString('id-ID')}` : '—'}
              </span>
            </div>
          </div>
        )}

        {/* Transfer / EDC Note */}
        {method === 'TRANSFER' && transferEnabled && (
          <div className="pos-payment-group flex flex-col gap-1.5 shrink-0">
            <span className="text-xs font-medium text-on-surface-variant">Transfer Bank / Mesin EDC</span>
            <p className="text-xs text-on-surface-variant bg-surface-dim border border-outline-variant rounded-lg p-2.5 leading-relaxed">
              Pastikan bukti transfer bank atau struk mesin EDC sudah disetujui sebesar{' '}
              <strong className="font-mono text-on-surface">Rp {grandTotal.toLocaleString('id-ID')}</strong> sebelum menyelesaikan pembayaran.
            </p>
          </div>
        )}

        {/* Split Input */}
        {method === 'SPLIT' && splitEnabled && (
          <div className="pos-payment-group flex flex-col gap-1.5 shrink-0">
            <span className="text-xs font-medium text-on-surface-variant">Pembayaran Split (Tunai + QRIS)</span>
            
            <div className="flex flex-col gap-1">
              <label htmlFor="split-cash-input" className="text-xs text-on-surface-variant font-medium">Nominal tunai</label>
              <div className="relative">
                <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-on-surface-variant text-xs font-medium">Rp</span>
                <input
                  id="split-cash-input"
                  name="split_cash_amount"
                  type="text"
                  data-received-input="true"
                  inputMode="numeric"
                  enterKeyHint="done"
                  aria-label="Nominal tunai gabungan"
                  value={splitCashAmount ? splitCashAmount.toLocaleString('id-ID') : ''}
                  onChange={e => {
                    const res = sanitizeNumericFieldInput(e.target.value, {
                      kind: 'currency',
                      previousValue: splitCashAmount > 0 ? String(splitCashAmount) : '',
                    });
                    if (res.warning) {
                      onToast?.(res.warning, 'info');
                      return;
                    }
                    const val = Number(res.digits) || 0;
                    const clampedVal = Math.min(grandTotal, val);
                    setSplitCashAmount(clampedVal);
                    setSplitQrisAmount(Math.max(0, grandTotal - clampedVal));
                  }}
                  placeholder="0"
                  className="w-full bg-surface-dim border border-outline-variant rounded-lg py-1 pl-8 pr-3 text-on-surface font-mono font-semibold text-xs focus:border-primary focus:outline-none transition-colors"
                />
              </div>
            </div>

            <div className="flex justify-between items-center border-t border-outline-variant/60 pt-2 text-xs">
              <span className="text-on-surface-variant">Sisa QRIS</span>
              <span className="font-mono font-semibold text-on-surface tabular-nums">Rp {splitQrisAmount.toLocaleString('id-ID')}</span>
            </div>
          </div>
        )}

      </div>

      {/* ── Fixed Pay Button at Bottom (Sole Core Teal Primary CTA) ──────────────── */}
      <div className="shrink-0 pt-1">
        {method === 'CASH' && received > 0 && received < grandTotal && grandTotal > 0 && (
          <div className="mb-1 text-center text-xs text-error font-medium">
            Kurang Rp {(grandTotal - received).toLocaleString('id-ID')}
          </div>
        )}
        <button
          id="btn-pay"
          type="button"
          onClick={handlePay}
          disabled={!canPay}
          className="w-full bg-primary hover:bg-primary-hover text-on-primary font-semibold text-sm rounded-lg py-2.5 flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:cursor-not-allowed"
        >
          <MonitorSmartphone size={16} aria-hidden="true" />
          <span>
            {paying
              ? 'Memproses...'
              : method === 'QRIS'
              ? grandTotal > 0
                ? `Bayar QRIS · Rp ${grandTotal.toLocaleString('id-ID')}`
                : 'Bayar QRIS'
              : method === 'TRANSFER'
              ? grandTotal > 0
                ? `Bayar Transfer · Rp ${grandTotal.toLocaleString('id-ID')}`
                : 'Bayar Transfer / EDC'
              : method === 'SPLIT'
              ? grandTotal > 0
                ? `Bayar Gabungan · Rp ${grandTotal.toLocaleString('id-ID')}`
                : 'Bayar Gabungan'
              : grandTotal > 0
              ? `Bayar Rp ${grandTotal.toLocaleString('id-ID')}`
              : 'Proses Bayar'}
          </span>
          {!paying && (
            <kbd aria-hidden="true" className="pos-kbd-hint hidden sm:inline-block px-1.5 py-0.5 text-[0.6875rem] font-mono rounded bg-black/15 text-current">
              ↵
            </kbd>
          )}
        </button>
      </div>
    </aside>
  );

  if (isMobileDrawer) {
    return (
      <ModalDialog
        id="mobile-payment-dialog"
        open
        onClose={() => onCloseMobileDrawer?.()}
        title="Pembayaran Kasir"
        icon={<Banknote size={18} aria-hidden="true" />}
        maxWidth="28rem"
        bodyClassName="p-2 overflow-y-auto flex-1 min-h-0"
      >
        {panelContent}
      </ModalDialog>
    );
  }

  return panelContent;
}

