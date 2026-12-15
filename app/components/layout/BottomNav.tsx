"use client";

import type { CashSession } from '@/types/api';
import type { PosMode } from '@/lib/pos/mode';
import React, { useEffect, useRef, useState } from 'react';
import { Store, Shield, MessageSquareText, Menu, X, Printer, Calculator, Keyboard, House, Sun, Moon, LogOut, RefreshCw, BarChart3, ReceiptText } from 'lucide-react';
import Link from 'next/link';

interface BottomNavProps {
  mode: PosMode;
  onModeChange: (mode: PosMode) => void;
  userRole?: string;
  onReprint?: () => void;
  onToggleAi?: () => void;
  onToggleShortcuts?: () => void;
  onToggleCalculator?: () => void;
  onOpenShiftHistory?: () => void;
  onCloseSession?: () => void;
  activeSession?: CashSession | null;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onLogout: () => void;
}

export default function BottomNav({
  mode,
  onModeChange,
  userRole,
  onReprint,
  onToggleAi,
  onToggleShortcuts,
  onToggleCalculator,
  onOpenShiftHistory,
  onCloseSession,
  activeSession,
  theme,
  onToggleTheme,
  onLogout,
}: BottomNavProps) {
  const [showMenu, setShowMenu] = useState(false);
  const sheetRef = useRef<HTMLDialogElement>(null);
  const menuBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const dialog = sheetRef.current;
    if (!dialog) return;

    if (showMenu) {
      if (!dialog.open) {
        if (typeof dialog.showModal === 'function') {
          dialog.showModal();
        } else {
          dialog.setAttribute('open', '');
        }
      }
    } else if (dialog.open) {
      dialog.close();
      menuBtnRef.current?.focus();
    }
  }, [showMenu]);

  return (
    <>
      {/* Native Top-Layer Mobile Bottom Sheet <dialog> (Modern Web Guidance) */}
      <dialog
        ref={sheetRef}
        id="mobile-ops-sheet-dialog"
        aria-labelledby="bottom-nav-menu-title"
        onCancel={(e) => {
          e.preventDefault();
          setShowMenu(false);
        }}
        onClick={(e) => {
          if (e.target === sheetRef.current) {
            setShowMenu(false);
          }
        }}
        className="app-sheet-dialog sm:hidden"
      >
        <div className="p-4 pb-[max(1rem,env(safe-area-inset-bottom))] overflow-y-auto flex flex-col">
          <div className="w-9 h-1 rounded-full bg-outline-variant mx-auto mb-3" aria-hidden="true" />
          <div className="flex justify-between items-center pb-3 border-b border-outline-variant mb-3">
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-primary" aria-hidden="true" />
              <h3 id="bottom-nav-menu-title" className="font-heading font-bold text-sm text-on-surface">Menu Operasional</h3>
            </div>
            <button
              type="button"
              onClick={() => setShowMenu(false)}
              aria-label="Tutup menu operasional"
              className="p-2 text-on-surface-variant hover:text-on-surface rounded-lg bg-surface-container-low cursor-pointer"
            >
              <X size={18} />
            </button>
          </div>

            <div className="grid grid-cols-3 gap-2">
              {userRole === 'owner' && onToggleAi && (
                <button
                  onClick={() => { onToggleAi(); setShowMenu(false); }}
                  className="flex flex-col items-center justify-center p-3 rounded-xl bg-primary-container border border-signal-teal/40 text-on-primary-container transition-colors cursor-pointer"
                >
                  <MessageSquareText size={20} className="mb-1" />
                  <span className="text-[11px] font-semibold">Velo AI</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => { onReprint?.(); setShowMenu(false); }}
                disabled={!onReprint}
                className="flex flex-col items-center justify-center p-3 rounded-xl bg-surface-dim border border-outline-variant text-on-surface hover:bg-surface-container-high disabled:opacity-40 transition-colors cursor-pointer"
              >
                <Printer size={20} className="mb-1 text-primary" />
                <span className="text-[11px] font-semibold">Cetak Struk</span>
              </button>

              {onOpenShiftHistory && (
                <button
                  type="button"
                  onClick={() => { onOpenShiftHistory(); setShowMenu(false); }}
                  className="flex flex-col items-center justify-center p-3 rounded-xl bg-surface-dim border border-outline-variant text-on-surface hover:bg-surface-container-high transition-colors cursor-pointer"
                >
                  <ReceiptText size={20} className="mb-1 text-primary" />
                  <span className="text-[11px] font-semibold">Riwayat</span>
                </button>
              )}

              {userRole === 'owner' && (
                <Link
                  href="/pos/reports"
                  onClick={() => setShowMenu(false)}
                  className="flex flex-col items-center justify-center p-3 rounded-xl bg-surface-dim border border-outline-variant text-on-surface hover:bg-surface-container-high transition-colors cursor-pointer"
                >
                  <BarChart3 size={20} className="mb-1 text-signal-teal" />
                  <span className="text-[11px] font-semibold text-center leading-tight">Laporan Harian</span>
                </Link>
              )}

              {onToggleCalculator && (
                <button
                  onClick={() => { onToggleCalculator(); setShowMenu(false); }}
                  className="flex flex-col items-center justify-center p-3 rounded-xl bg-surface-dim border border-outline-variant text-on-surface hover:bg-surface-container-high transition-colors cursor-pointer"
                >
                  <Calculator size={20} className="mb-1 text-secondary" />
                  <span className="text-[11px] font-semibold">Kalkulator</span>
                </button>
              )}

              {onToggleShortcuts && (
                <button
                  onClick={() => { onToggleShortcuts(); setShowMenu(false); }}
                  className="flex flex-col items-center justify-center p-3 rounded-xl bg-surface-dim border border-outline-variant text-on-surface hover:bg-surface-container-high transition-colors cursor-pointer"
                >
                  <Keyboard size={20} className="mb-1 text-tertiary" />
                  <span className="text-[11px] font-semibold">Shortcuts</span>
                </button>
              )}

              <button
                onClick={() => { onToggleTheme(); setShowMenu(false); }}
                className="flex flex-col items-center justify-center p-3 rounded-xl bg-surface-dim border border-outline-variant text-on-surface hover:bg-surface-container-high transition-colors cursor-pointer"
              >
                {theme === 'dark' ? <Sun size={20} className="mb-1 text-warning" /> : <Moon size={20} className="mb-1 text-secondary" />}
                <span className="text-[11px] font-semibold">{theme === 'dark' ? 'Mode Terang' : 'Mode Gelap'}</span>
              </button>

              <button
                onClick={() => window.location.reload()}
                className="flex flex-col items-center justify-center p-3 rounded-xl bg-surface-dim border border-outline-variant text-on-surface hover:bg-surface-container-high transition-colors cursor-pointer"
              >
                <RefreshCw size={20} className="mb-1 text-on-surface-variant" />
                <span className="text-[11px] font-semibold">Refresh</span>
              </button>

              {activeSession && onCloseSession && (
                <button
                  onClick={() => { onCloseSession(); setShowMenu(false); }}
                  className="flex flex-col items-center justify-center p-3 rounded-xl bg-error-container border border-error/25 text-on-error-container transition-colors cursor-pointer"
                >
                  <LogOut size={20} className="mb-1" />
                  <span className="text-[11px] font-semibold">Tutup Shift</span>
                </button>
              )}
            </div>

            <div className="mt-3 pt-3 border-t border-outline-variant flex justify-between items-center">
              <span className="text-xs text-on-surface-variant font-medium">
                Sesi: <strong className="text-on-surface capitalize">{userRole || 'Cashier'}</strong>
              </span>
              <button
                type="button"
                onClick={() => {
                  setShowMenu(false);
                  onLogout();
                }}
                className="px-3.5 py-2 rounded-lg bg-error-container text-on-error-container text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <LogOut size={14} />
                Keluar
              </button>
            </div>
        </div>
      </dialog>

      {/* Fixed Bottom Navigation Bar (<640px / sm:hidden) */}
      <nav
        id="mobile-bottom-nav"
        aria-label="Mobile Navigation"
        className="fixed bottom-0 inset-x-0 h-16 bg-surface-container-lowest/97 backdrop-blur-sm border-t border-outline-variant flex items-center justify-around z-40 sm:hidden px-2"
      >
        <Link href="/mobile" className="flex flex-col items-center justify-center flex-1 min-h-11 text-on-surface-variant hover:text-on-surface">
          <House size={20} />
          <span className="text-[10px] mt-0.5 font-medium">Beranda</span>
        </Link>

        {/* Mode Kasir / Warung */}
        <button
          type="button"
          onClick={() => onModeChange('warung')}
          aria-current={mode === 'warung' ? 'page' : undefined}
          aria-pressed={mode === 'warung'}
          className={`flex flex-col items-center justify-center flex-1 min-h-11 py-1.5 rounded-lg transition-colors cursor-pointer ${
            mode === 'warung'
              ? 'text-on-primary-container font-bold bg-primary-container'
              : 'text-on-surface-variant hover:text-on-surface'
          }`}
        >
          <Store size={20} />
          <span className="text-[10px] mt-0.5">Kasir</span>
        </button>

        {/* Mode Admin (Owner Only) */}
        {userRole === 'owner' && (
          <button
            type="button"
            onClick={() => onModeChange('admin')}
            aria-current={mode === 'admin' ? 'page' : undefined}
            aria-pressed={mode === 'admin'}
            className={`flex flex-col items-center justify-center flex-1 min-h-11 py-1.5 rounded-lg transition-colors cursor-pointer ${
              mode === 'admin'
                ? 'text-on-primary-container font-bold bg-primary-container'
                : 'text-on-surface-variant hover:text-on-surface'
            }`}
          >
            <Shield size={20} />
            <span className="text-[10px] mt-0.5">Admin</span>
          </button>
        )}

        {/* More Operations Menu */}
        <button
          ref={menuBtnRef}
          type="button"
          aria-expanded={showMenu}
          aria-controls="mobile-ops-sheet-dialog"
          aria-label="Menu operasional"
          onClick={() => setShowMenu(prev => !prev)}
          className={`flex flex-col items-center justify-center flex-1 min-h-11 py-1.5 rounded-lg transition-colors cursor-pointer ${
            showMenu ? 'text-on-primary-container bg-primary-container font-bold' : 'text-on-surface-variant hover:text-on-surface'
          }`}
        >
          <Menu size={20} />
          <span className="text-[10px] mt-0.5">Menu</span>
        </button>
      </nav>
    </>
  );
}
