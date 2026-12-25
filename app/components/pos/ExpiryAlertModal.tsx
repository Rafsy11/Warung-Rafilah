"use client";

import React, { useMemo } from 'react';
import { AlertTriangle, CalendarClock, ExternalLink } from 'lucide-react';
import ModalDialog from '@/components/ui/ModalDialog';
import { normalizeCategoryDisplay } from '@/lib/pos/product-input-validation';

export interface ExpiringProductItem {
  id: string;
  barcode: string;
  name: string;
  category?: string | null;
  unit?: string | null;
  stock_qty: number | string;
  nearest_expiry_date: string;
  days_until_expiry: number | string;
}

export interface ExpiryAlertModalProps {
  /** Controls modal visibility */
  open: boolean;
  /** List of already-expired or soon-to-expire products */
  items: readonly ExpiringProductItem[];
  /** Whether the active user has owner access to jump to Admin Product Management */
  isOwner: boolean;
  /** Dismisses the popup for now */
  onClose: () => void;
  /** Optional handler to suppress automatic reminders for the rest of the current WIB date */
  onDismissForToday?: () => void;
  /** Optional owner shortcut to open the Admin Product Management view */
  onManageProducts?: () => void;
}

function formatExpiryDateId(rawDate: string): string {
  const trimmed = rawDate.trim();
  // Pure calendar date (YYYY-MM-DD): render directly without timezone shift
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const [year, month, day] = trimmed.split('-').map(Number);
    const dt = new Date(Date.UTC(year, month - 1, day));
    return new Intl.DateTimeFormat('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(dt);
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return trimmed.slice(0, 10);
  return new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Jakarta',
  }).format(parsed);
}

/**
 * Proactive native `<dialog>` alert listing expired and soon-to-expire inventory items.
 *
 * @param props - Visibility, product list, role flag, and dismiss/navigation callbacks.
 * @returns Accessible modal dialog highlighting expiry urgency.
 * @example
 * <ExpiryAlertModal open={showExpiry} items={expiringItems} isOwner={isOwner} onClose={close} />
 */
export default function ExpiryAlertModal({
  open,
  items,
  isOwner,
  onClose,
  onDismissForToday,
  onManageProducts,
}: ExpiryAlertModalProps) {
  const { expiredCount, soonCount, sortedItems } = useMemo(() => {
    const normalized = items.map(item => ({
      ...item,
      daysNum: Number(item.days_until_expiry ?? 0),
      stockNum: Number(item.stock_qty ?? 0),
    }));
    normalized.sort((a, b) => a.daysNum - b.daysNum);
    let expired = 0;
    let soon = 0;
    for (const entry of normalized) {
      if (entry.daysNum <= 0) expired += 1;
      else soon += 1;
    }
    return { expiredCount: expired, soonCount: soon, sortedItems: normalized };
  }, [items]);

  const subtitle = useMemo(() => {
    const parts: string[] = [];
    if (expiredCount > 0) parts.push(`${expiredCount} sudah kedaluwarsa`);
    if (soonCount > 0) parts.push(`${soonCount} akan kedaluwarsa ≤ 7 hari`);
    return parts.join(' · ') || 'Periksa stok yang mendekati tanggal kedaluwarsa.';
  }, [expiredCount, soonCount]);

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      id="expiry-alert-modal"
      title="Peringatan Barang Kedaluwarsa"
      subtitle={subtitle}
      maxWidth="38rem"
      icon={
        <AlertTriangle
          size={18}
          className={expiredCount > 0 ? 'text-error' : 'text-warning'}
        />
      }
      footer={
        <div className="w-full flex flex-wrap items-center justify-between gap-2.5">
          <div>
            {onDismissForToday && (
              <button
                type="button"
                onClick={onDismissForToday}
                className="px-3 py-2 rounded-lg text-xs font-medium text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high transition-colors cursor-pointer"
              >
                Jangan ingatkan hari ini
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-lg text-xs font-semibold text-on-surface bg-surface-container-high hover:bg-surface-container-highest transition-colors cursor-pointer"
            >
              {onDismissForToday ? 'Ingatkan Nanti' : 'Tutup'}
            </button>
            {isOwner && onManageProducts && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onManageProducts();
                }}
                className="px-4 py-2 rounded-lg text-xs font-semibold bg-primary text-on-primary hover:bg-primary/90 transition-colors cursor-pointer inline-flex items-center gap-1.5"
              >
                <span>Kelola di Produk</span>
                <ExternalLink size={13} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      }
    >
      <div className="space-y-3.5">
        <div className="flex flex-wrap items-center gap-2">
          {expiredCount > 0 && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-error-container/70 text-on-error-container border border-error/25 text-xs font-semibold tabular-nums">
              <AlertTriangle size={13} aria-hidden="true" />
              {expiredCount} sudah kedaluwarsa
            </span>
          )}
          {soonCount > 0 && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-warning-container/70 text-on-warning-container border border-warning/25 text-xs font-semibold tabular-nums">
              <CalendarClock size={13} aria-hidden="true" />
              {soonCount} sisa ≤ 7 hari
            </span>
          )}
        </div>

        <div className="border border-outline-variant rounded-xl overflow-hidden bg-surface-container-low/50">
          <div className="max-h-[46dvh] overflow-y-auto overscroll-contain divide-y divide-outline-variant/60">
            {sortedItems.map(item => {
              const isExpired = item.daysNum <= 0;
              const statusLabel =
                item.daysNum < 0
                  ? `Lewat ${Math.abs(item.daysNum)} hari`
                  : item.daysNum === 0
                    ? 'Kedaluwarsa hari ini'
                    : `Sisa ${item.daysNum} hari`;

              return (
                <div
                  key={item.id}
                  className="px-3.5 py-3 flex items-start justify-between gap-3 bg-surface-container-lowest/60"
                >
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-sm text-on-surface truncate" title={item.name}>
                      {item.name}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5 text-xs text-on-surface-variant">
                      <span className="font-mono">{item.barcode}</span>
                      <span aria-hidden="true">·</span>
                      <span className="max-w-[10rem] truncate inline-block align-bottom" title={normalizeCategoryDisplay(item.category)}>
                        {normalizeCategoryDisplay(item.category)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums font-medium text-on-surface">
                        Stok: {item.stockNum} {item.unit || 'pcs'}
                      </span>
                    </div>
                  </div>
                  <div className="shrink-0 text-right space-y-1">
                    <span
                      className={`inline-block px-2 py-0.5 rounded-md text-[11px] font-semibold tabular-nums ${
                        isExpired
                          ? 'bg-error-container text-on-error-container border border-error/25'
                          : 'bg-warning-container text-on-warning-container border border-warning/25'
                      }`}
                    >
                      {statusLabel}
                    </span>
                    <div className="text-[11px] text-on-surface-variant font-mono tabular-nums">
                      {formatExpiryDateId(item.nearest_expiry_date)}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <p className="text-xs text-on-surface-variant leading-relaxed">
          Segera pisahkan barang yang sudah kedaluwarsa dari rak jual atau catat penyesuaian stok rusak/kedaluwarsa agar laporan inventaris tetap akurat.
        </p>
      </div>
    </ModalDialog>
  );
}
