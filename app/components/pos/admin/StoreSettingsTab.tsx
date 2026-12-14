"use client";

import React, { useState, useRef } from 'react';
import {
  Store,
  Printer,
  QrCode,
  SlidersHorizontal,
  Save,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Upload,
  Trash2,
} from 'lucide-react';
import { useDeferredEffect } from '@/lib/useDeferredEffect';
import { useStoreSettings } from '@/components/providers/StoreSettingsProvider';
import {
  MAX_QRIS_IMAGE_DATA_LENGTH,
  STORE_SETTINGS_LIMITS,
  type PrintMode,
} from '@/lib/store-settings-types';
import { printReceipt } from '@/lib/print/receipt';

interface StoreSettingsTabProps {
  onToast: (msg: string, type: 'success' | 'error' | 'info') => void;
}

const PRINT_MODE_OPTIONS: ReadonlyArray<{
  value: PrintMode;
  label: string;
  desc: string;
}> = [
  {
    value: 'browser',
    label: 'Browser Print / PDF (Universal)',
    desc: 'Cocok untuk printer USB Windows/Mac, AirPrint, atau simpan PDF struk 58mm.',
  },
  {
    value: 'bluetooth',
    label: 'Bluetooth Thermal 58mm (Web Bluetooth)',
    desc: 'Koneksi langsung ke printer thermal Bluetooth dari Chrome Android/Desktop.',
  },
  {
    value: 'cups',
    label: 'Server Thermal CUPS (Silent Print Linux)',
    desc: 'Cetak senyap otomatis via server lokal Linux CUPS (tanpa dialog browser).',
  },
];

const MAX_QRIS_DIMENSION_PX = 480;

async function compressQrisImage(file: File): Promise<string> {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
    throw new Error('Format file harus PNG, JPG, atau WebP.');
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Gagal membaca file gambar QRIS.'));
      el.src = objectUrl;
    });

    const scale = Math.min(1, MAX_QRIS_DIMENSION_PX / Math.max(img.width, img.height, 1));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Browser tidak mendukung pemrosesan gambar.');

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    const pngUrl = canvas.toDataURL('image/png');
    if (pngUrl.length <= MAX_QRIS_IMAGE_DATA_LENGTH) {
      return pngUrl;
    }

    const jpegUrl = canvas.toDataURL('image/jpeg', 0.85);
    if (jpegUrl.length <= MAX_QRIS_IMAGE_DATA_LENGTH) {
      return jpegUrl;
    }

    throw new Error('Gambar terlalu besar setelah kompresi. Gunakan gambar QRIS yang lebih kecil.');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Owner-only Store Profile, Receipt Printer Mode, Static QRIS Upload, and Operational Preferences form.
 * Follows Modern Web Guidance accessible form patterns: explicit label/id pairs,
 * fieldset/legend grouping, radio selection matrix, autocomplete hints, and non-blocking validation.
 */
export default function StoreSettingsTab({ onToast }: StoreSettingsTabProps) {
  const { settings, loading, updateSettings } = useStoreSettings();
  const qrisFileRef = useRef<HTMLInputElement>(null);

  const [storeName, setStoreName] = useState(settings.store_name);
  const [storeSubtitle, setStoreSubtitle] = useState(settings.store_subtitle);
  const [storeAddress, setStoreAddress] = useState(settings.store_address);
  const [storePhone, setStorePhone] = useState(settings.store_phone);
  const [qrisNmid, setQrisNmid] = useState(settings.qris_nmid);
  const [qrisImageData, setQrisImageData] = useState(settings.qris_image_data);
  const [receiptFooter, setReceiptFooter] = useState(settings.receipt_footer);
  const [printMode, setPrintMode] = useState<PrintMode>(settings.print_mode);
  const [autoPrintReceipt, setAutoPrintReceipt] = useState(settings.auto_print_receipt);
  const [ppobEnabled, setPpobEnabled] = useState(settings.ppob_enabled);

  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [savedNotice, setSavedNotice] = useState(false);

  useDeferredEffect(() => {
    setStoreName(settings.store_name);
    setStoreSubtitle(settings.store_subtitle);
    setStoreAddress(settings.store_address);
    setStorePhone(settings.store_phone);
    setQrisNmid(settings.qris_nmid);
    setQrisImageData(settings.qris_image_data);
    setReceiptFooter(settings.receipt_footer);
    setPrintMode(settings.print_mode);
    setAutoPrintReceipt(settings.auto_print_receipt);
    setPpobEnabled(settings.ppob_enabled);
  }, [settings]);

  const handleQrisFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setFormError('');
    setSavedNotice(false);
    try {
      const dataUrl = await compressQrisImage(file);
      setQrisImageData(dataUrl);
      onToast('Gambar QRIS siap disimpan. Klik Simpan Pengaturan.', 'info');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal memproses gambar QRIS.';
      setFormError(message);
      onToast(message, 'error');
    }
  };

  const handleTestPrint = () => {
    printReceipt(
      {
        type: 'warung',
        transaction_code: 'TEST-PRINT-001',
        cashier: 'Owner Test',
        items: [
          { name: 'Contoh Produk 1', qty: 1, unit_price: 15000, subtotal: 15000 },
          { name: 'Contoh Produk 2', qty: 2, unit_price: 5000, subtotal: 10000 },
        ],
        total: 25000,
        payment_method: 'CASH',
        payment_received: 50000,
        change: 25000,
        timestamp: new Date(),
      },
      {
        store_name: storeName.trim() || settings.store_name,
        store_address: storeAddress.trim(),
        store_phone: storePhone.trim(),
        receipt_footer: receiptFooter.trim() || settings.receipt_footer,
        print_mode: printMode,
      }
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    setSavedNotice(false);

    if (storeName.trim().length < 2) {
      setFormError('Nama toko minimal 2 karakter.');
      document.getElementById('settings-store-name')?.focus();
      return;
    }

    setSaving(true);
    try {
      const result = await updateSettings({
        store_name: storeName.trim(),
        store_subtitle: storeSubtitle.trim(),
        store_address: storeAddress.trim(),
        store_phone: storePhone.trim(),
        qris_nmid: qrisNmid.trim(),
        qris_image_data: qrisImageData,
        receipt_footer: receiptFooter.trim(),
        print_mode: printMode,
        auto_print_receipt: autoPrintReceipt,
        ppob_enabled: ppobEnabled,
      });

      if (!result.ok) {
        setFormError(result.error || 'Gagal menyimpan pengaturan toko.');
        onToast(result.error || 'Gagal menyimpan pengaturan toko.', 'error');
        return;
      }

      setSavedNotice(true);
      onToast('Pengaturan toko berhasil disimpan.', 'success');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section
      id="store-settings-tab"
      aria-labelledby="store-settings-heading"
      className="flex-1 bg-surface-container-low rounded-2xl border border-outline-variant p-4 sm:p-6 overflow-y-auto h-full w-full"
    >
      <div className="max-w-2xl mx-auto flex flex-col gap-5">
        <header className="flex items-start justify-between gap-3 border-b border-outline-variant pb-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-primary-container text-on-primary-container border border-signal-teal/30 flex items-center justify-center shrink-0">
              <Store size={20} aria-hidden="true" />
            </div>
            <div>
              <h2 id="store-settings-heading" className="font-heading text-lg font-bold text-on-surface">
                Pengaturan Toko &amp; Operasional
              </h2>
              <p className="text-xs text-on-surface-variant mt-0.5">
                Identitas usaha, mode printer struk, gambar QRIS statis, dan modul opsional.
              </p>
            </div>
          </div>
          {loading && <Loader2 size={16} className="animate-spin text-on-surface-variant shrink-0 mt-1" />}
        </header>

        {formError && (
          <div role="alert" className="flex items-center gap-2.5 bg-error-container text-on-error-container border border-error/25 rounded-xl px-4 py-3 text-xs font-semibold">
            <AlertCircle size={16} className="shrink-0" aria-hidden="true" />
            <span>{formError}</span>
          </div>
        )}

        {savedNotice && !formError && (
          <div role="status" className="flex items-center gap-2.5 bg-success-container text-on-success-container border border-success/25 rounded-xl px-4 py-3 text-xs font-semibold">
            <CheckCircle2 size={16} className="shrink-0" aria-hidden="true" />
            <span>Perubahan tersimpan dan langsung aktif di seluruh halaman kasir.</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="flex flex-col gap-6" noValidate>
          {/* Identity Fieldset */}
          <fieldset className="bg-surface-container-lowest border border-outline-variant rounded-xl p-4 sm:p-5 flex flex-col gap-4">
            <legend className="px-2 text-xs font-bold uppercase tracking-wider text-on-surface-variant flex items-center gap-1.5">
              <Store size={14} className="text-primary" aria-hidden="true" />
              Identitas Usaha
            </legend>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="settings-store-name" className="text-xs font-semibold text-on-surface">
                Nama Toko / Usaha <span aria-hidden="true" className="text-error">*</span>
              </label>
              <input
                id="settings-store-name"
                name="store_name"
                type="text"
                autoComplete="organization"
                required
                minLength={2}
                maxLength={STORE_SETTINGS_LIMITS.store_name}
                value={storeName}
                onChange={e => { setStoreName(e.target.value); setFormError(''); setSavedNotice(false); }}
                aria-invalid={formError ? 'true' : undefined}
                aria-describedby="settings-store-name-hint"
                placeholder="Contoh: Toko Berkah Jaya, Kopi Senja"
                className="min-h-[44px] bg-surface-dim border border-outline-variant rounded-lg px-3.5 py-2.5 text-sm text-on-surface focus:border-primary focus:ring-2 focus:ring-primary/20 outline-none transition-colors"
                disabled={saving}
              />
              <span id="settings-store-name-hint" className="text-[11px] text-on-surface-variant">
                Tampil di header aplikasi, halaman login, struk belanja, dan ekspor CSV.
              </span>
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="settings-store-subtitle" className="text-xs font-semibold text-on-surface">
                Subjudul / Kategori Usaha
              </label>
              <input
                id="settings-store-subtitle"
                name="store_subtitle"
                type="text"
                maxLength={STORE_SETTINGS_LIMITS.store_subtitle}
                value={storeSubtitle}
                onChange={e => { setStoreSubtitle(e.target.value); setSavedNotice(false); }}
                placeholder="Contoh: Minimarket & Sembako, Kafe & Bakery"
                className="min-h-[44px] bg-surface-dim border border-outline-variant rounded-lg px-3.5 py-2.5 text-sm text-on-surface focus:border-primary focus:ring-2 focus:ring-primary/20 outline-none transition-colors"
                disabled={saving}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="settings-store-address" className="text-xs font-semibold text-on-surface">
                Alamat Toko
              </label>
              <textarea
                id="settings-store-address"
                name="store_address"
                autoComplete="street-address"
                rows={2}
                maxLength={STORE_SETTINGS_LIMITS.store_address}
                value={storeAddress}
                onChange={e => { setStoreAddress(e.target.value); setSavedNotice(false); }}
                placeholder="Jl. Merdeka No. 12, Kel. Sukamaju, Kec. Pusat"
                className="bg-surface-dim border border-outline-variant rounded-lg px-3.5 py-2.5 text-sm text-on-surface focus:border-primary focus:ring-2 focus:ring-primary/20 outline-none transition-colors resize-y"
                disabled={saving}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="settings-store-phone" className="text-xs font-semibold text-on-surface">
                Nomor Telepon / WhatsApp Toko
              </label>
              <input
                id="settings-store-phone"
                name="store_phone"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                maxLength={STORE_SETTINGS_LIMITS.store_phone}
                value={storePhone}
                onChange={e => { setStorePhone(e.target.value); setSavedNotice(false); }}
                placeholder="0812xxxxxxxx"
                className="min-h-[44px] bg-surface-dim border border-outline-variant rounded-lg px-3.5 py-2.5 text-sm font-mono text-on-surface focus:border-primary focus:ring-2 focus:ring-primary/20 outline-none transition-colors"
                disabled={saving}
              />
            </div>
          </fieldset>

          {/* QRIS Fieldset */}
          <fieldset className="bg-surface-container-lowest border border-outline-variant rounded-xl p-4 sm:p-5 flex flex-col gap-4">
            <legend className="px-2 text-xs font-bold uppercase tracking-wider text-on-surface-variant flex items-center gap-1.5">
              <QrCode size={14} className="text-primary" aria-hidden="true" />
              Pembayaran QRIS Merchant
            </legend>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="settings-qris-nmid" className="text-xs font-semibold text-on-surface">
                NMID QRIS Merchant (Opsional)
              </label>
              <input
                id="settings-qris-nmid"
                name="qris_nmid"
                type="text"
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
                maxLength={STORE_SETTINGS_LIMITS.qris_nmid}
                value={qrisNmid}
                onChange={e => { setQrisNmid(e.target.value); setSavedNotice(false); }}
                placeholder="ID1020xxxxxxxxxx"
                className="min-h-[44px] bg-surface-dim border border-outline-variant rounded-lg px-3.5 py-2.5 text-sm font-mono text-on-surface focus:border-primary focus:ring-2 focus:ring-primary/20 outline-none transition-colors"
                disabled={saving}
              />
            </div>

            <div className="flex flex-col gap-2">
              <span className="text-xs font-semibold text-on-surface">
                Gambar QRIS Statis (Opsional)
              </span>
              <p className="text-[11px] text-on-surface-variant">
                Unggah gambar QRIS merchant Anda (PNG/JPG/WebP) agar langsung tampil di layar pembayaran QRIS untuk di-scan pelanggan.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                {qrisImageData && (
                  <div className="p-2 rounded-xl bg-white border border-outline-variant shrink-0">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={qrisImageData}
                      alt="Pratinjau QRIS statis merchant"
                      className="w-24 h-24 object-contain"
                    />
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={qrisFileRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={handleQrisFileChange}
                    className="hidden"
                    aria-label="Pilih file gambar QRIS"
                  />
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => qrisFileRef.current?.click()}
                    className="min-h-[40px] px-3.5 py-2 rounded-lg bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-xs font-semibold text-on-surface flex items-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <Upload size={14} aria-hidden="true" />
                    <span>{qrisImageData ? 'Ganti Gambar QRIS' : 'Unggah Gambar QRIS'}</span>
                  </button>
                  {qrisImageData && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => { setQrisImageData(''); setSavedNotice(false); }}
                      className="min-h-[40px] px-3 py-2 rounded-lg bg-error-container/60 hover:bg-error-container text-on-error-container border border-error/25 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <Trash2 size={14} aria-hidden="true" />
                      <span>Hapus</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          </fieldset>

          {/* Printer & Receipt Fieldset */}
          <fieldset className="bg-surface-container-lowest border border-outline-variant rounded-xl p-4 sm:p-5 flex flex-col gap-4">
            <legend className="px-2 text-xs font-bold uppercase tracking-wider text-on-surface-variant flex items-center gap-1.5">
              <Printer size={14} className="text-primary" aria-hidden="true" />
              Printer &amp; Struk Belanja
            </legend>

            <div className="flex flex-col gap-2" role="radiogroup" aria-label="Pilih mode printer struk">
              <span className="text-xs font-semibold text-on-surface">Mode Printer</span>
              {PRINT_MODE_OPTIONS.map(opt => (
                <label
                  key={opt.value}
                  htmlFor={`print-mode-${opt.value}`}
                  className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${
                    printMode === opt.value
                      ? 'bg-primary-container/50 border-signal-teal text-on-surface'
                      : 'bg-surface-dim border-outline-variant text-on-surface-variant hover:border-outline'
                  }`}
                >
                  <input
                    id={`print-mode-${opt.value}`}
                    type="radio"
                    name="print_mode"
                    value={opt.value}
                    checked={printMode === opt.value}
                    onChange={() => { setPrintMode(opt.value); setSavedNotice(false); }}
                    disabled={saving}
                    className="mt-0.5 w-4 h-4 accent-primary cursor-pointer shrink-0"
                  />
                  <span className="flex flex-col">
                    <span className="text-xs font-semibold text-on-surface">{opt.label}</span>
                    <span className="text-[11px] text-on-surface-variant mt-0.5">{opt.desc}</span>
                  </span>
                </label>
              ))}
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="settings-receipt-footer" className="text-xs font-semibold text-on-surface">
                Pesan Footer Struk
              </label>
              <input
                id="settings-receipt-footer"
                name="receipt_footer"
                type="text"
                maxLength={STORE_SETTINGS_LIMITS.receipt_footer}
                value={receiptFooter}
                onChange={e => { setReceiptFooter(e.target.value); setSavedNotice(false); }}
                placeholder="Terima kasih telah berbelanja!"
                className="min-h-[44px] bg-surface-dim border border-outline-variant rounded-lg px-3.5 py-2.5 text-sm text-on-surface focus:border-primary focus:ring-2 focus:ring-primary/20 outline-none transition-colors"
                disabled={saving}
              />
            </div>

            <div className="flex items-start gap-3 pt-1">
              <input
                id="settings-auto-print"
                name="auto_print_receipt"
                type="checkbox"
                checked={autoPrintReceipt}
                onChange={e => { setAutoPrintReceipt(e.target.checked); setSavedNotice(false); }}
                disabled={saving}
                className="mt-0.5 w-5 h-5 accent-primary rounded cursor-pointer shrink-0"
              />
              <label htmlFor="settings-auto-print" className="flex flex-col cursor-pointer">
                <span className="text-xs font-semibold text-on-surface">
                  Cetak struk otomatis setelah pembayaran berhasil
                </span>
                <span className="text-[11px] text-on-surface-variant mt-0.5">
                  Jika nonaktif, kasir akan melihat dialog konfirmasi cetak cepat setelah transaksi selesai.
                </span>
              </label>
            </div>

            <div>
              <button
                type="button"
                onClick={handleTestPrint}
                className="min-h-[40px] px-4 py-2 rounded-lg bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-xs font-semibold text-on-surface inline-flex items-center gap-2 cursor-pointer transition-colors"
              >
                <Printer size={14} className="text-primary" aria-hidden="true" />
                <span>Test Cetak Struk</span>
              </button>
            </div>
          </fieldset>

          {/* Optional Modules Fieldset */}
          <fieldset className="bg-surface-container-lowest border border-outline-variant rounded-xl p-4 sm:p-5 flex flex-col gap-3">
            <legend className="px-2 text-xs font-bold uppercase tracking-wider text-on-surface-variant flex items-center gap-1.5">
              <SlidersHorizontal size={14} className="text-primary" aria-hidden="true" />
              Modul Tambahan (Opsional)
            </legend>

            <div className="flex items-start gap-3">
              <input
                id="settings-ppob-enabled"
                name="ppob_enabled"
                type="checkbox"
                checked={ppobEnabled}
                onChange={e => { setPpobEnabled(e.target.checked); setSavedNotice(false); }}
                disabled={saving}
                className="mt-0.5 w-5 h-5 accent-primary rounded cursor-pointer shrink-0"
              />
              <label htmlFor="settings-ppob-enabled" className="flex flex-col cursor-pointer">
                <span className="text-xs font-semibold text-on-surface">
                  Aktifkan Modul Layanan Digital / Agen PPOB
                </span>
                <span className="text-[11px] text-on-surface-variant mt-0.5">
                  Menampilkan tombol + Digital di kasir, tab Saldo Agen, serta laporan komisi &amp; tutup kas PPOB.
                </span>
              </label>
            </div>
          </fieldset>

          <div className="flex justify-end pt-1">
            <button
              type="submit"
              disabled={saving}
              className="min-h-[44px] px-6 py-2.5 rounded-xl bg-primary hover:bg-primary-hover text-on-primary font-bold text-sm transition-colors cursor-pointer flex items-center gap-2 disabled:opacity-50"
            >
              {saving ? (
                <>
                  <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                  <span>Menyimpan...</span>
                </>
              ) : (
                <>
                  <Save size={16} aria-hidden="true" />
                  <span>Simpan Pengaturan</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </section>
  );
}
