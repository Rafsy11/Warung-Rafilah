"use client";

import React, { useEffect } from 'react';
import { X, Keyboard, Monitor, ShoppingBag, CreditCard, Wrench } from 'lucide-react';

interface KeyboardShortcutsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export default function KeyboardShortcutsModal({ isOpen, onClose }: KeyboardShortcutsModalProps) {
  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey, true);
    return () => window.removeEventListener('keydown', handleKey, true);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const shortcutGroups = [
    {
      title: 'Navigasi Utama',
      icon: <Monitor className="w-5 h-5 text-primary" />,
      items: [
        { key: 'F1', desc: 'Pindah ke Mode WARUNG (POS Penjualan)' },
        { key: 'F3', desc: 'Pindah ke Mode ADMIN (Manajemen Data) *Owner Only*' },
      ]
    },
    {
      title: 'Transaksi POS (Warung)',
      icon: <ShoppingBag className="w-5 h-5 text-success" />,
      items: [
        { key: 'F7', desc: 'Fokus ke Input Cari & Scan Produk' },
        { key: 'F9', desc: 'Pindah ke Panel Pembayaran / Selesaikan Transaksi' },
        { key: 'Alt + N', desc: 'Tambah Produk Tanpa Barcode / Manual' },
        { key: 'Alt + P', desc: 'Selesaikan & Proses Pembayaran (Bayar)' },
        { key: 'F10', desc: 'Cetak Ulang (Reprint) Struk Terakhir' },
        { key: 'Esc', desc: 'Kosongkan Keranjang / Tutup Dialog Aktif' },
      ]
    },
    {
      title: 'Pilihan Pembayaran',
      icon: <CreditCard className="w-5 h-5 text-warning" />,
      items: [
        { key: 'Alt + 1', desc: 'Pilih Pembayaran Tunai (CASH)' },
        { key: 'Alt + 2', desc: 'Pilih Pembayaran QRIS' },
        { key: 'Alt + 3', desc: 'Pilih Pembayaran Campuran (SPLIT)' },
        { key: 'Alt + 4', desc: 'Pilih Pembayaran Hutang / Kasbon (DEBT)' },
        { key: 'Alt + S', desc: 'Pilih Pelanggan (Hutang / Member)' },
        { key: 'Alt + A', desc: 'Bayar Tunai Uang Pas (Instant Exact Cash)' },
        { key: '* (Numpad)', desc: 'Buka Laci Kasir (Kick Cash Drawer) Saja' },
      ]
    },
    {
      title: 'Alat Bantu & Informasi',
      icon: <Wrench className="w-5 h-5 text-secondary" />,
      items: [
        { key: 'F4', desc: 'Tampilkan / Tutup Detail Status Kas & Laci' },
        { key: 'Alt + C', desc: 'Buka / Tutup Kalkulator POS' },
        { key: 'F6', desc: 'Buka / Tutup Asisten AI (Velo) *Owner Only*' },
        { key: 'F8', desc: 'Tampilkan / Tutup Panduan Shortcut Keyboard ini' },
      ]
    }
  ];

  return (
    <dialog
      id="keyboard-shortcuts-dialog"
      open
      aria-modal="true"
      aria-labelledby="shortcuts-modal-title"
      className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/75 backdrop-blur-md animate-in fade-in duration-200 w-full h-full border-none p-0"
      onClick={onClose}
    >
      <section 
        id="keyboard-shortcuts-card"
        className="bg-surface-container-lowest border border-outline-variant rounded-2xl w-full max-w-2xl overflow-hidden animate-in zoom-in-95 duration-150"
        onClick={e => e.stopPropagation()}
      >
        {/* Modal Header */}
        <header id="shortcuts-modal-header" className="relative px-6 py-5 border-b border-outline-variant/50 flex items-center justify-between bg-surface-container-highest/20">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-primary/10 border border-primary/20 flex items-center justify-center text-primary shadow-inner">
              <Keyboard className="w-5 h-5" />
            </div>
            <div>
              <h2 id="shortcuts-modal-title" className="text-lg font-black tracking-wide text-on-surface">PANDUAN SHORTCUT KEYBOARD</h2>
              <p className="text-xs text-on-surface-variant/80 font-medium">Gunakan tombol shortcut untuk mempercepat pengoperasian mesin POS</p>
            </div>
          </div>
          <button
            id="btn-close-shortcuts-modal"
            type="button"
            onClick={onClose}
            className="p-2 hover:bg-surface-container-highest rounded-full text-on-surface-variant hover:text-on-surface transition-all duration-150 active:scale-90 cursor-pointer"
            aria-label="Tutup Panduan Shortcut [Esc]"
            title="Tutup [Esc]"
          >
            <X className="w-5 h-5" />
          </button>
        </header>

        {/* Modal Content Grid */}
        <section id="shortcuts-grid-section" className="p-6 grid grid-cols-1 md:grid-cols-2 gap-6 max-h-[70dvh] overflow-y-auto">

          {shortcutGroups.map((group, gIdx) => (
            <article 
              key={gIdx} 
              id={`shortcut-group-${gIdx}`}
              className="bg-surface-container-lowest/40 border border-outline-variant/20 rounded-2xl p-4 flex flex-col gap-3.5 hover:border-outline-variant/60 hover:bg-surface-container-lowest/80 transition-all duration-200 shadow-sm"
            >
              <header className="flex items-center gap-2 border-b border-outline-variant/25 pb-2.5">
                {group.icon}
                <h3 className="font-bold text-sm tracking-wide text-on-surface/90 uppercase">{group.title}</h3>
              </header>
              <div className="flex flex-col gap-2.5">
                {group.items.map((item, iIdx) => (
                  <div key={iIdx} className="flex justify-between items-center gap-4 text-xs">
                    <span className="text-on-surface-variant font-medium leading-relaxed">{item.desc}</span>
                    <kbd className="px-2.5 py-1 bg-surface-container-highest border border-outline-variant rounded-lg font-mono font-bold text-primary shadow-sm tracking-wide shrink-0">
                      {item.key}
                    </kbd>
                  </div>
                ))}
              </div>
            </article>
          ))}
        </section>

        {/* Modal Footer */}
        <footer id="shortcuts-modal-footer" className="px-6 py-4 bg-surface-container-highest/30 border-t border-outline-variant/50 flex justify-between items-center text-xs text-on-surface-variant font-medium">
          <span>* Shortcut dinonaktifkan sementara ketika Anda sedang mengetik di form input / teks.</span>
            <button
            id="btn-understand-shortcuts"
            type="button"
            onClick={onClose}
            className="px-5 py-2 bg-primary text-on-primary hover:bg-primary-hover font-semibold rounded-lg transition-colors cursor-pointer"
          >
            Mengerti
          </button>
        </footer>
      </section>
    </dialog>
  );
}
