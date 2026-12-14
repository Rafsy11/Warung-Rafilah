"use client";

import React, { useState } from 'react';
import { Store, Printer, QrCode, SlidersHorizontal, Save, Loader2, CheckCircle2, AlertCircle } from 'lucide-react';
import { useDeferredEffect } from '@/lib/useDeferredEffect';
import { useStoreSettings } from '@/components/providers/StoreSettingsProvider';
import { STORE_SETTINGS_LIMITS } from '@/lib/store-settings-types';

interface StoreSettingsTabProps {
  onToast: (msg: string, type: 'success' | 'error' | 'info') => void;
}

/**
 * Owner-only Store Profile, Receipt, QRIS, and Operational Preferences form.
 * Follows Modern Web Guidance accessible form patterns: explicit label/id pairs,
 * fieldset/legend grouping, autocomplete hints, and non-blocking inline validation.
 */
export default function StoreSettingsTab({ onToast }: StoreSettingsTabProps) {
  const { settings, loading, updateSettings } = useStoreSettings();

  const [storeName, setStoreName] = useState(settings.store_name);
  const [storeSubtitle, setStoreSubtitle] = useState(settings.store_subtitle);
  const [storeAddress, setStoreAddress] = useState(settings.store_address);
  const [storePhone, setStorePhone] = useState(settings.store_phone);
  const [qrisNmid, setQrisNmid] = useState(settings.qris_nmid);
  const [receiptFooter, setReceiptFooter] = useState(settings.receipt_footer);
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
    setReceiptFooter(settings.receipt_footer);
    setAutoPrintReceipt(settings.auto_print_receipt);
    setPpobEnabled(settings.ppob_enabled);
  }, [settings]);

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
        receipt_footer: receiptFooter.trim(),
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
                Identitas usaha yang tampil pada header kasir, struk thermal, QRIS, laporan, dan asisten Velo.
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

          {/* Receipt & QRIS Fieldset */}
          <fieldset className="bg-surface-container-lowest border border-outline-variant rounded-xl p-4 sm:p-5 flex flex-col gap-4">
            <legend className="px-2 text-xs font-bold uppercase tracking-wider text-on-surface-variant flex items-center gap-1.5">
              <QrCode size={14} className="text-primary" aria-hidden="true" />
              QRIS &amp; Struk Belanja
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

            <div className="flex flex-col gap-1.5">
              <label htmlFor="settings-receipt-footer" className="text-xs font-semibold text-on-surface">
                Pesan Footer Struk Thermal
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
                <span className="text-xs font-semibold text-on-surface flex items-center gap-1.5">
                  <Printer size={13} className="text-primary" aria-hidden="true" />
                  Cetak struk otomatis setelah pembayaran berhasil
                </span>
                <span className="text-[11px] text-on-surface-variant mt-0.5">
                  Jika nonaktif, kasir akan melihat dialog konfirmasi cetak cepat setelah transaksi selesai.
                </span>
              </label>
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
                  Menampilkan tombol + Digital di kasir, tab Saldo Agen, serta laporan komisi &amp; tutup kas PPOB. Nonaktifkan untuk tampilan ritel UMKM yang lebih bersih.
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
