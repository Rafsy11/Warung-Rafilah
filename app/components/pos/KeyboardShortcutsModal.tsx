"use client";

import React from 'react';
import { Keyboard, Monitor, ShoppingBag, CreditCard, Wrench } from 'lucide-react';
import ModalDialog from '@/components/ui/ModalDialog';

interface KeyboardShortcutsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const SHORTCUT_GROUPS = [
  {
    title: 'Navigasi Utama',
    icon: <Monitor className="w-4 h-4 text-primary" aria-hidden="true" />,
    items: [
      { key: 'F1', desc: 'Pindah ke Mode Kasir (POS Penjualan)' },
      { key: 'F3', desc: 'Pindah ke Mode Admin (Khusus Owner) / Diskon (Kasir)' },
    ],
  },
  {
    title: 'Transaksi Kasir',
    icon: <ShoppingBag className="w-4 h-4 text-success" aria-hidden="true" />,
    items: [
      { key: 'F7', desc: 'Fokus ke Input Cari & Scan Produk' },
      { key: 'F9', desc: 'Pindah ke Panel Pembayaran' },
      { key: 'Alt + N', desc: 'Tambah Item Manual / Tanpa Barcode' },
      { key: 'Alt + P', desc: 'Selesaikan & Proses Pembayaran' },
      { key: 'F10', desc: 'Cetak Ulang Struk Terakhir' },
      { key: 'Esc', desc: 'Tutup Dialog/Menu atau Kosongkan Keranjang' },
    ],
  },
  {
    title: 'Pilihan Pembayaran',
    icon: <CreditCard className="w-4 h-4 text-warning" aria-hidden="true" />,
    items: [
      { key: 'Alt + 1', desc: 'Pilih Pembayaran Tunai' },
      { key: 'Alt + 2', desc: 'Pilih Pembayaran QRIS' },
      { key: 'Alt + 3', desc: 'Pilih Pembayaran Gabungan (Tunai + QRIS)' },
      { key: 'Alt + 4', desc: 'Pilih Pembayaran Bon Pelanggan' },
      { key: 'Alt + S', desc: 'Cari / Pilih Pelanggan (Bon)' },
      { key: 'Alt + A', desc: 'Bayar Tunai Uang Pas' },
      { key: '* (Numpad)', desc: 'Buka Laci Kasir (Kick Cash Drawer)' },
    ],
  },
  {
    title: 'Alat Bantu & Informasi',
    icon: <Wrench className="w-4 h-4 text-secondary" aria-hidden="true" />,
    items: [
      { key: 'F4', desc: 'Tampilkan / Tutup Detail Status Kas Laci' },
      { key: 'Alt + C', desc: 'Buka / Tutup Kalkulator POS' },
      { key: 'F6', desc: 'Buka / Tutup Asisten Velo (Khusus Owner)' },
      { key: 'F8', desc: 'Tampilkan / Tutup Panduan Shortcut ini' },
    ],
  },
] as const;

export default function KeyboardShortcutsModal({ isOpen, onClose }: KeyboardShortcutsModalProps) {
  return (
    <ModalDialog
      id="keyboard-shortcuts-dialog"
      open={isOpen}
      onClose={onClose}
      title="Panduan Shortcut Keyboard"
      subtitle="Gunakan tombol pintasan untuk mempercepat transaksi di mesin kasir"
      icon={<Keyboard size={18} aria-hidden="true" />}
      maxWidth="44rem"
      footer={
        <div className="w-full flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs text-on-surface-variant">
            * Shortcut dinonaktifkan sementara ketika mengetik di kolom input teks.
          </span>
          <button
            id="btn-understand-shortcuts"
            type="button"
            onClick={onClose}
            className="px-5 py-2 bg-primary text-on-primary hover:bg-primary-hover text-xs font-semibold rounded-lg transition-colors cursor-pointer"
          >
            Mengerti
          </button>
        </div>
      }
    >
      <section id="shortcuts-grid-section" className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {SHORTCUT_GROUPS.map((group, gIdx) => (
          <article
            key={group.title}
            id={`shortcut-group-${gIdx}`}
            className="bg-surface-container-low border border-outline-variant rounded-xl p-4 flex flex-col gap-3"
          >
            <header className="flex items-center gap-2 border-b border-outline-variant pb-2">
              {group.icon}
              <h2 className="font-heading font-bold text-xs tracking-wide text-on-surface uppercase">{group.title}</h2>
            </header>
            <div className="flex flex-col gap-2">
              {group.items.map((item) => (
                <div key={item.key} className="flex justify-between items-center gap-3 text-xs">
                  <span className="text-on-surface-variant leading-snug">{item.desc}</span>
                  <kbd className="px-2 py-1 bg-surface-container-highest border border-outline-variant rounded-md font-mono font-bold text-primary text-[11px] shrink-0">
                    {item.key}
                  </kbd>
                </div>
              ))}
            </div>
          </article>
        ))}
      </section>
    </ModalDialog>
  );
}
