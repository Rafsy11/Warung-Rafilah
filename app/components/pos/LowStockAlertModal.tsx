'use client';

import React, { useMemo } from 'react';
import { AlertTriangle, ExternalLink, PackageX, TrendingDown } from 'lucide-react';
import ModalDialog from '@/components/ui/ModalDialog';
import { classifyStockLevel, getStockAlertBadgeMeta } from '@/lib/pos/stock-alerts';

export interface LowStockAlertItem {
  id: string;
  barcode: string;
  name: string;
  unit?: string | null;
  stock_qty: number | string;
  reorder_threshold?: number | string | null;
}

export interface LowStockAlertModalProps {
  open: boolean;
  items: readonly LowStockAlertItem[];
  isOwner: boolean;
  onClose: () => void;
  onDismissForToday?: () => void;
  onManageProcurement?: () => void;
}

/**
 * Proactive daily modal alerting Owners and Warehouse staff about out-of-stock,
 * critical, and approaching-minimum inventory items.
 *
 * @param props - Visibility, alert items, role flag, and dismiss/navigation callbacks.
 * @example <LowStockAlertModal open={show} items={lowStockItems} isOwner={true} onClose={close} />
 */
export default function LowStockAlertModal({
  open,
  items,
  isOwner,
  onClose,
  onDismissForToday,
  onManageProcurement,
}: LowStockAlertModalProps) {
  const { outCount, criticalCount, approachingCount, sorted } = useMemo(() => {
    const orderRank = { out: 0, critical: 1, approaching: 2, ok: 3 } as const;
    const enriched = items
      .map(item => ({
        ...item,
        level: classifyStockLevel(item.stock_qty, item.reorder_threshold),
        stockNum: Number(item.stock_qty ?? 0),
        thresholdNum: Number(item.reorder_threshold ?? 5),
      }))
      .filter(entry => entry.level !== 'ok')
      .sort((a, b) => orderRank[a.level] - orderRank[b.level] || a.stockNum - b.stockNum);

    return {
      outCount: enriched.filter(e => e.level === 'out').length,
      criticalCount: enriched.filter(e => e.level === 'critical').length,
      approachingCount: enriched.filter(e => e.level === 'approaching').length,
      sorted: enriched,
    };
  }, [items]);

  const subtitle = useMemo(() => {
    const parts: string[] = [];
    if (outCount > 0) parts.push(`${outCount} habis`);
    if (criticalCount > 0) parts.push(`${criticalCount} stok kritis`);
    if (approachingCount > 0) parts.push(`${approachingCount} mendekati batas min.`);
    return parts.join(' · ') || 'Segera rencanakan restok sebelum kehabisan.';
  }, [outCount, criticalCount, approachingCount]);

  return (
    <ModalDialog
      id="low-stock-alert-modal"
      open={open}
      onClose={onClose}
      title="Peringatan Stok Menipis"
      subtitle={subtitle}
      maxWidth="38rem"
      icon={
        <TrendingDown
          size={18}
          className={outCount > 0 ? 'text-error' : 'text-warning'}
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
              Tutup
            </button>
            {isOwner && onManageProcurement && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onManageProcurement();
                }}
                className="px-4 py-2 rounded-lg text-xs font-semibold bg-primary text-on-primary hover:bg-primary-hover transition-colors cursor-pointer inline-flex items-center gap-1.5"
              >
                <span>Buka Daftar Kulakan</span>
                <ExternalLink size={13} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      }
    >
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          {outCount > 0 && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-error-container/70 text-on-error-container border border-error/25 text-xs font-semibold tabular-nums">
              <PackageX size={13} aria-hidden="true" />
              {outCount} habis
            </span>
          )}
          {criticalCount > 0 && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-warning-container/70 text-on-warning-container border border-warning/25 text-xs font-semibold tabular-nums">
              <AlertTriangle size={13} aria-hidden="true" />
              {criticalCount} kritis
            </span>
          )}
          {approachingCount > 0 && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-surface-container-high text-warning border border-warning/30 text-xs font-semibold tabular-nums">
              <TrendingDown size={13} aria-hidden="true" />
              {approachingCount} mendekati min.
            </span>
          )}
        </div>

        <div className="border border-outline-variant rounded-xl overflow-hidden bg-surface-container-low/50">
          <div className="max-h-[45dvh] overflow-y-auto overscroll-contain divide-y divide-outline-variant/60">
            {sorted.slice(0, 50).map(item => {
              const badge = getStockAlertBadgeMeta(item.level);
              return (
                <div
                  key={item.id}
                  className="px-3.5 py-2.5 flex items-center justify-between gap-3 bg-surface-container-lowest/60"
                >
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-sm text-on-surface truncate" title={item.name}>
                      {item.name}
                    </div>
                    <div className="text-xs text-on-surface-variant font-mono mt-0.5">
                      {item.barcode} · Batas min: {item.thresholdNum} {item.unit || 'pcs'}
                    </div>
                  </div>
                  <div className="shrink-0 text-right space-y-1">
                    <span className={`inline-block px-2 py-0.5 rounded-md text-[11px] font-semibold border whitespace-nowrap ${badge.className}`}>
                      {badge.label}
                    </span>
                    <div className="text-xs font-mono font-bold text-on-surface tabular-nums">
                      Sisa: {item.stockNum} {item.unit || 'pcs'}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </ModalDialog>
  );
}
