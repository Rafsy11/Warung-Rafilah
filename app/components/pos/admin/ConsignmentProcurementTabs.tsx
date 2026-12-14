"use client";

import React, { useState, useCallback } from 'react';
import { Truck, History, Tag, Loader2 } from 'lucide-react';
import type { ConsignmentSummary, ConsignmentLog, ProcurementItem } from '@/types/api';
import { useDeferredEffect } from '@/lib/useDeferredEffect';
import { useStoreSettings } from '@/components/providers/StoreSettingsProvider';
import ConfirmDialog from '@/components/ui/ConfirmDialog';

interface TabProps {
  onToast: (msg: string, type: 'success' | 'error' | 'info') => void;
}

/**
 * Supplier consignment sales ledger and settlement panel.
 *
 * @param props.onToast Toast notification handler
 * @example <ConsignmentTab onToast={showToast} />
 */
export function ConsignmentTab({ onToast }: TabProps) {
  const [consignmentSummary, setConsignmentSummary] = useState<ConsignmentSummary[]>([]);
  const [consignmentLogs, setConsignmentLogs] = useState<ConsignmentLog[]>([]);
  const [loadingConsignment, setLoadingConsignment] = useState(false);
  const [settleSupplier, setSettleSupplier] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const fetchConsignmentData = useCallback(async () => {
    setLoadingConsignment(true);
    try {
      const [sumRes, logRes] = await Promise.all([
        fetch('/api/consignment/ledger?summary=true'),
        fetch('/api/consignment/ledger'),
      ]);
      if (sumRes.ok && logRes.ok) {
        const sumData = await sumRes.json();
        const logData = await logRes.json();
        setConsignmentSummary(sumData.summary || []);
        setConsignmentLogs(logData.logs || []);
      }
    } catch {
      onToast('Gagal memuat data konsinyasi.', 'error');
    } finally {
      setLoadingConsignment(false);
    }
  }, [onToast]);

  useDeferredEffect(() => {
    fetchConsignmentData();
  }, [fetchConsignmentData]);

  const handleConfirmSettle = async () => {
    if (!settleSupplier) return;
    setSaving(true);
    try {
      const res = await fetch('/api/consignment/ledger', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ supplier_name: settleSupplier }),
      });
      if (res.ok) {
        onToast(`✓ Setoran barang titipan untuk "${settleSupplier}" berhasil dilunasi.`, 'success');
        fetchConsignmentData();
      } else {
        const err = await res.json();
        onToast(err.error || 'Gagal melunasi setoran.', 'error');
      }
    } catch {
      onToast('Koneksi database bermasalah.', 'error');
    } finally {
      setSaving(false);
      setSettleSupplier(null);
    }
  };

  return (
    <div className="flex-1 min-w-0 flex flex-col lg:flex-row gap-3.5 overflow-y-auto lg:overflow-hidden h-full w-full">
      {/* LEFT: Supplier summary */}
      <div className="w-full lg:w-[360px] bg-surface-container-lowest rounded-xl border border-outline-variant p-4 flex flex-col shrink-0 overflow-y-auto">
        <div className="flex items-center gap-2 mb-4 border-b border-outline-variant/30 pb-3 shrink-0">
          <Truck size={18} className="text-secondary" />
          <h3 className="font-headline-sm text-headline-sm font-bold text-on-surface">
            Ringkasan Supplier
          </h3>
        </div>

        {loadingConsignment ? (
          <div className="flex items-center justify-center py-12 text-on-surface-variant">
            <Loader2 size={24} className="animate-spin mr-2" /> Loading...
          </div>
        ) : consignmentSummary.length === 0 ? (
          <div className="text-center py-12 text-on-surface-variant opacity-60 text-sm italic">
            Belum ada data setoran barang titipan.
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {consignmentSummary.map(s => (
              <div key={s.supplier_name} className="bg-surface-container-high rounded-xl border border-outline-variant/30 p-4 flex flex-col gap-3">
                <div>
                  <div className="font-bold text-on-surface text-base">{s.supplier_name}</div>
                  <div className="text-xs text-on-surface-variant opacity-75 mt-0.5">Total Terjual: {Number(s.total_sold_qty)} unit</div>
                </div>

                <div className="grid grid-cols-2 gap-2 border-t border-b border-outline-variant/20 py-2 my-1 text-xs font-mono">
                  <div>
                    <span className="text-[10px] text-on-surface-variant block uppercase">Telah Dibayar</span>
                    <span className="text-emerald-400 font-bold text-sm">Rp {Number(s.total_paid_owed).toLocaleString('id-ID')}</span>
                  </div>
                  <div>
                    <span className="text-[10px] text-on-surface-variant block uppercase">Belum Dibayar</span>
                    <span className="text-error font-bold text-sm">Rp {Number(s.total_unpaid_owed).toLocaleString('id-ID')}</span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setSettleSupplier(s.supplier_name)}
                  disabled={saving || Number(s.total_unpaid_owed) <= 0}
                  className="bg-primary hover:bg-primary-hover text-on-primary disabled:opacity-40 text-xs font-bold py-2 px-3 rounded-lg text-center transition-colors cursor-pointer w-full"
                >
                  LUNASI SETORAN
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* RIGHT: Detailed logs */}
      <div className="flex-1 flex flex-col bg-surface-container rounded-xl border border-outline-variant p-4 overflow-hidden">
        <div className="flex justify-between items-center mb-4 shrink-0">
          <div className="flex items-center gap-2">
            <History size={20} className="text-secondary" />
            <h2 className="font-headline-sm text-headline-sm text-on-surface font-bold">
              Riwayat Penjualan Barang Titipan
            </h2>
          </div>
          <button
            type="button"
            onClick={fetchConsignmentData}
            disabled={loadingConsignment}
            className="bg-surface-container-highest border border-outline-variant text-on-surface font-label-md text-label-md rounded-lg px-4 py-2 hover:bg-surface-container-high transition-colors disabled:opacity-40 cursor-pointer"
          >
            {loadingConsignment ? 'Loading...' : 'Refresh'}
          </button>
        </div>

        <div tabIndex={0} role="region" aria-label="Tabel riwayat penjualan barang titipan" className="flex-1 responsive-table-region border border-outline-variant rounded-lg bg-surface-dim">
          {loadingConsignment ? (
            <div className="flex items-center justify-center h-48 text-on-surface-variant">
              <Loader2 size={24} className="animate-spin mr-2" /> Memuat mutasi konsinyasi...
            </div>
          ) : consignmentLogs.length === 0 ? (
            <div className="flex items-center justify-center h-48 text-on-surface-variant">
              Belum ada riwayat penjualan barang titipan.
            </div>
          ) : (
            <table className="w-full text-left border-collapse font-label-md text-label-md">
              <thead>
                <tr className="bg-surface-container border-b border-outline-variant font-label-sm text-label-sm text-on-surface-variant uppercase tracking-wider sticky top-0 z-10">
                  <th className="p-3 pl-4">Tanggal Ritel</th>
                  <th className="p-3">Nama Barang</th>
                  <th className="p-3">Supplier</th>
                  <th className="p-3 text-center">Terjual</th>
                  <th className="p-3 text-right">Bagi Hasil</th>
                  <th className="p-3 text-right">Total Setoran</th>
                  <th className="p-3 text-center">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline-variant/20">
                {consignmentLogs.map(log => (
                  <tr key={log.id} className="hover:bg-surface-container-high/40 transition-colors">
                    <td className="p-3 pl-4 text-on-surface-variant text-[11px] font-mono leading-none">
                      {new Date(log.created_at).toLocaleDateString('id-ID')}<br />
                      <span className="opacity-55 text-[9px]">{new Date(log.created_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}</span>
                    </td>
                    <td className="p-3 font-semibold text-on-surface">{log.product_name}</td>
                    <td className="p-3 text-on-surface-variant">{log.supplier_name}</td>
                    <td className="p-3 text-center font-mono text-on-surface">
                      {Number(log.qty_sold)} {log.product_unit || 'pcs'}
                    </td>
                    <td className="p-3 text-right font-mono text-on-surface-variant">
                      Rp {Number(log.cost_share).toLocaleString('id-ID')}
                    </td>
                    <td className="p-3 text-right font-mono font-bold text-on-surface">
                      Rp {Number(log.total_owed).toLocaleString('id-ID')}
                    </td>
                    <td className="p-3 text-center">
                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                        log.status === 'paid'
                          ? 'bg-success-container text-on-success-container border border-success/25'
                          : 'bg-error-container text-on-error-container border border-error/25'
                      }`}>
                        {log.status === 'paid' ? 'Lunas' : 'Belum Setor'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <ConfirmDialog
        id="consignment-settle-confirm-dialog"
        open={Boolean(settleSupplier)}
        title="Lunasi Setoran Konsinyasi?"
        description={settleSupplier ? `Seluruh setoran penjualan barang titipan untuk "${settleSupplier}" akan ditandai lunas.` : ''}
        confirmLabel="Ya, Lunasi"
        tone="primary"
        busy={saving}
        onConfirm={handleConfirmSettle}
        onCancel={() => setSettleSupplier(null)}
      />
    </div>
  );
}

/**
 * Automatic low-stock reorder (kulakan) list with estimated restock budget
 * and WhatsApp shopping list export.
 *
 * @param props.onToast Toast notification handler
 * @example <ProcurementTab onToast={showToast} />
 */
export function ProcurementTab({ onToast }: TabProps) {
  const { settings: storeSettings } = useStoreSettings();
  const [procurementItems, setProcurementItems] = useState<ProcurementItem[]>([]);
  const [loadingProcurement, setLoadingProcurement] = useState(false);
  const [totalEstimatedCost, setTotalEstimatedCost] = useState(0);

  const fetchProcurementList = useCallback(async () => {
    setLoadingProcurement(true);
    try {
      const res = await fetch('/api/products/procurement-list');
      if (res.ok) {
        const data = await res.json();
        setProcurementItems(data.items || []);
        setTotalEstimatedCost(Number(data.total_estimated_cost || 0));
      } else {
        onToast('Gagal memuat daftar kulakan.', 'error');
      }
    } catch {
      onToast('Koneksi bermasalah saat memuat daftar kulakan.', 'error');
    } finally {
      setLoadingProcurement(false);
    }
  }, [onToast]);

  useDeferredEffect(() => {
    fetchProcurementList();
  }, [fetchProcurementList]);

  const handleShareViaWhatsapp = () => {
    const text = procurementItems
      .map(
        p =>
          `- ${p.name} (Barcode: ${p.barcode}) | Stok Saat Ini: ${Number(p.stock_qty)} | Batas Min: ${Number(p.reorder_threshold)} | Rekomendasi Beli: ${Number(p.suggested_qty)} ${p.unit}`
      )
      .join('\n');
    const totalCost = `Estimasi Total Biaya Kulakan: Rp ${totalEstimatedCost.toLocaleString('id-ID')}`;
    const formatted = `*DAFTAR KULAKAN ${storeSettings.store_name.toUpperCase()}*\n\n${text}\n\n${totalCost}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(formatted)}`, '_blank', 'noopener,noreferrer');
  };

  return (
    <div className="flex-1 min-w-0 flex flex-col lg:flex-row gap-3.5 overflow-y-auto lg:overflow-hidden h-full w-full">
      <div className="flex-1 flex flex-col bg-surface-container rounded-xl border border-outline-variant p-5 overflow-hidden">
        <div className="flex flex-wrap justify-between items-center gap-2 mb-4 shrink-0">
          <div className="flex items-center gap-2">
            <Tag size={20} className="text-secondary" />
            <h2 className="font-headline-sm text-headline-sm text-on-surface font-bold">
              Daftar Kulakan / Belanja Reorder Otomatis
            </h2>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={fetchProcurementList}
              disabled={loadingProcurement}
              className="bg-surface-container-highest border border-outline-variant text-on-surface font-label-md text-label-md rounded-lg px-4 py-2 hover:bg-surface-container-high transition-colors disabled:opacity-40 cursor-pointer"
            >
              {loadingProcurement ? 'Loading...' : 'Refresh'}
            </button>
            <button
              type="button"
              onClick={handleShareViaWhatsapp}
              disabled={procurementItems.length === 0}
              className="bg-emerald-600 hover:bg-emerald-500 text-white font-label-md text-label-md font-bold rounded-lg px-4 py-2 flex items-center gap-1.5 transition-colors disabled:opacity-40 cursor-pointer"
            >
              Kirim via WA
            </button>
          </div>
        </div>

        <div className="bg-secondary-container/10 border border-secondary/20 rounded-xl p-4 mb-4 flex items-center justify-between shrink-0 font-label-md text-label-md">
          <span className="font-semibold text-on-surface-variant uppercase tracking-wider">Total Estimasi Modal Belanja Kulakan</span>
          <span className="font-black text-xl text-secondary font-mono">
            Rp {totalEstimatedCost.toLocaleString('id-ID')}
          </span>
        </div>

        <div tabIndex={0} role="region" aria-label="Tabel daftar kulakan" className="flex-1 responsive-table-region border border-outline-variant rounded-lg bg-surface-dim">
          {loadingProcurement ? (
            <div className="flex items-center justify-center py-16 text-on-surface-variant">
              <Loader2 size={24} className="animate-spin mr-2" /> Menghitung kebutuhan belanja...
            </div>
          ) : procurementItems.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 text-on-surface-variant opacity-60 text-center">
              <Tag size={32} className="mb-2" />
              <p className="font-label-md text-label-md">Semua produk memiliki stok di atas batas minimum.</p>
              <p className="text-xs">Tidak ada barang yang perlu dibeli ulang saat ini.</p>
            </div>
          ) : (
            <table className="w-full text-left border-collapse font-label-md text-label-md">
              <thead>
                <tr className="bg-surface-container border-b border-outline-variant font-label-sm text-label-sm text-on-surface-variant uppercase tracking-wider sticky top-0 z-10">
                  <th className="p-3 pl-4">Barcode</th>
                  <th className="p-3">Nama Produk</th>
                  <th className="p-3 text-center">Stok Saat Ini</th>
                  <th className="p-3 text-center">Batas Minimum</th>
                  <th className="p-3 text-center">Saran Qty Beli</th>
                  <th className="p-3 text-right">Harga Modal</th>
                  <th className="p-3 text-right">Estimasi Biaya</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline-variant/20">
                {procurementItems.map(p => (
                  <tr key={p.id} className="hover:bg-surface-container-high/40 transition-colors">
                    <td className="p-3 pl-4 font-mono text-[11px] opacity-75">{p.barcode}</td>
                    <td className="p-3 font-semibold text-on-surface">{p.name}</td>
                    <td className="p-3 text-center">
                      <span className="bg-error-container text-on-error-container px-2 py-0.5 rounded text-[11px] font-bold">
                        {Number(p.stock_qty)} {p.unit}
                      </span>
                    </td>
                    <td className="p-3 text-center font-semibold text-on-surface-variant">
                      {Number(p.reorder_threshold)} {p.unit}
                    </td>
                    <td className="p-3 text-center font-bold text-secondary">
                      {Number(p.suggested_qty)} {p.unit}
                    </td>
                    <td className="p-3 text-right font-mono text-on-surface-variant">
                      Rp {Number(p.cost_price).toLocaleString('id-ID')}
                    </td>
                    <td className="p-3 text-right font-mono font-bold text-on-surface">
                      Rp {Number(p.estimated_cost).toLocaleString('id-ID')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
