"use client";

import React, { useMemo } from 'react';
import { Keyboard, Monitor, ShoppingBag, CreditCard, Wrench } from 'lucide-react';
import ModalDialog from '@/components/ui/ModalDialog';
import { useStoreSettings } from '@/components/providers/StoreSettingsProvider';

interface KeyboardShortcutsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export default function KeyboardShortcutsModal({ isOpen, onClose }: KeyboardShortcutsModalProps) {
  const { settings: storeSettings } = useStoreSettings();

  const shortcutColumns = useMemo(() => {
    const paymentItems = [
      { key: 'Alt + 1', desc: 'Pilih pembayaran Tunai' },
      { key: 'Alt + 2', desc: 'Pilih pembayaran QRIS' },
      ...(storeSettings.split_payment_enabled
        ? [{ key: 'Alt + 3', desc: 'Pilih pembayaran Gabungan (Tunai + QRIS)' }]
        : []),
      ...(storeSettings.transfer_payment_enabled
        ? [{ key: 'Alt + 4', desc: 'Pilih pembayaran Transfer / EDC' }]
        : []),
      { key: 'Alt + A', desc: 'Bayar tunai uang pas' },
      { key: '* (Numpad)', desc: 'Buka laci kasir' },
    ];

    return [
      [
        {
          id: 'shortcut-group-0',
          title: 'Navigasi utama',
          icon: <Monitor className="w-4 h-4 text-on-surface-variant" aria-hidden="true" />,
          items: [
            { key: 'F1', desc: 'Pindah ke mode Kasir' },
            { key: 'F2', desc: 'Pindah ke mode Admin (Khusus Pemilik) / Diskon (Kasir)' },
            { key: 'Ctrl + B', desc: 'Ciutkan / perluas sidebar Admin' },
          ],
        },
        {
          id: 'shortcut-group-1',
          title: 'Transaksi kasir',
          icon: <ShoppingBag className="w-4 h-4 text-on-surface-variant" aria-hidden="true" />,
          items: [
            { key: 'F7', desc: 'Fokus ke input cari & scan produk' },
            { key: 'F9', desc: 'Pindah ke panel pembayaran' },
            { key: 'Alt + N', desc: 'Tambah item manual tanpa barcode' },
            { key: 'Alt + P', desc: 'Selesaikan & proses pembayaran' },
            { key: 'F10', desc: 'Cetak ulang struk terakhir' },
            { key: 'Esc', desc: 'Tutup dialog atau kosongkan keranjang' },
          ],
        },
      ],
      [
        {
          id: 'shortcut-group-2',
          title: 'Pilihan pembayaran',
          icon: <CreditCard className="w-4 h-4 text-on-surface-variant" aria-hidden="true" />,
          items: paymentItems,
        },
        {
          id: 'shortcut-group-3',
          title: 'Alat bantu & informasi',
          icon: <Wrench className="w-4 h-4 text-on-surface-variant" aria-hidden="true" />,
          items: [
            { key: 'F4', desc: 'Tampilkan / tutup detail status kas laci' },
            { key: 'Alt + C', desc: 'Buka / tutup Kalkulator POS' },
            { key: 'F6', desc: 'Buka / tutup Asisten Velo (Khusus Pemilik)' },
            { key: 'F8', desc: 'Tampilkan / tutup pintasan keyboard' },
          ],
        },
      ],
    ];
  }, [storeSettings.split_payment_enabled, storeSettings.transfer_payment_enabled]);

  return (
    <ModalDialog
      id="keyboard-shortcuts-dialog"
      open={isOpen}
      onClose={onClose}
      title="Pintasan Keyboard"
      subtitle="Tombol cepat untuk mempercepat transaksi di kasir"
      icon={<Keyboard size={18} aria-hidden="true" />}
      maxWidth="44rem"
      footer={
        <div className="w-full flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs text-on-surface-variant">
            Pintasan nonaktif sementara saat mengetik di kolom teks.
          </span>
          <button
            id="btn-understand-shortcuts"
            type="button"
            onClick={onClose}
            className="px-4 py-2 bg-primary text-on-primary hover:bg-primary-hover text-xs font-semibold rounded-lg transition-colors cursor-pointer"
          >
            Tutup
          </button>
        </div>
      }
    >
      <section id="shortcuts-grid-section" className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
        {shortcutColumns.map((column, cIdx) => (
          <div key={cIdx} className="flex flex-col gap-4">
            {column.map((group) => (
              <article
                key={group.title}
                id={group.id}
                className="bg-surface-container-low border border-outline-variant rounded-xl p-4 flex flex-col gap-3"
              >
                <header className="flex items-center gap-2 border-b border-outline-variant pb-2">
                  {group.icon}
                  <h3 className="font-semibold text-xs text-on-surface">{group.title}</h3>
                </header>
                <div className="flex flex-col gap-2">
                  {group.items.map((item) => (
                    <div key={item.key} className="flex justify-between items-center gap-3 text-xs">
                      <span className="text-on-surface-variant leading-snug">{item.desc}</span>
                      <kbd className="px-2 py-0.5 bg-surface-container-highest border border-outline-variant rounded-md font-mono font-semibold text-on-surface text-[0.6875rem] shrink-0">
                        {item.key}
                      </kbd>
                    </div>
                  ))}
                </div>
              </article>
            ))}
          </div>
        ))}
      </section>
    </ModalDialog>
  );
}
