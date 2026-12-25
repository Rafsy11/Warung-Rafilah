"use client";

import type { CashSession, OutletSummary } from '@/types/api';
import type { PosMode } from '@/lib/pos/mode';
import React, { useEffect, useRef, useState } from 'react';
import { Store, Shield, MessageSquareText, Menu, X, Printer, Calculator, Keyboard, Sun, Moon, LogOut, RefreshCw, BarChart3, ReceiptText, Building2, Check, Boxes } from 'lucide-react';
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
  onRefreshData?: () => void;
  activeSession?: CashSession | null;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onLogout: () => void;
  outlets?: OutletSummary[];
  activeOutletId?: string;
  switchingOutlet?: boolean;
  onSwitchOutlet?: (outletId: string) => void;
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
  onRefreshData,
  activeSession,
  theme,
  onToggleTheme,
  onLogout,
  outlets = [],
  activeOutletId,
  switchingOutlet = false,
  onSwitchOutlet,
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
        className="app-sheet-dialog"
      >
        <div className="p-4 pb-[max(1rem,env(safe-area-inset-bottom))] overflow-y-auto flex flex-col">
          <div className="w-9 h-1 rounded-full bg-outline-variant mx-auto mb-3" aria-hidden="true" />
          <div className="flex justify-between items-center pb-3 border-b border-outline-variant mb-3">
            <h3 id="bottom-nav-menu-title" className="font-heading font-semibold text-sm text-on-surface">
              Menu Operasional
            </h3>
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
                  type="button"
                  onClick={() => { onToggleAi(); setShowMenu(false); }}
                  className="flex flex-col items-center justify-center p-3 rounded-lg bg-surface-dim border border-outline-variant text-on-surface hover:bg-surface-container-high transition-colors cursor-pointer"
                >
                  <MessageSquareText size={18} className="mb-1 text-on-surface-variant" aria-hidden="true" />
                  <span className="text-[0.6875rem] font-medium">Velo</span>
                </button>
              )}

              {userRole !== 'warehouse' && (
                <button
                  type="button"
                  onClick={() => { onReprint?.(); setShowMenu(false); }}
                  disabled={!onReprint}
                  className="flex flex-col items-center justify-center p-3 rounded-lg bg-surface-dim border border-outline-variant text-on-surface hover:bg-surface-container-high disabled:opacity-40 transition-colors cursor-pointer"
                >
                  <Printer size={18} className="mb-1 text-on-surface-variant" aria-hidden="true" />
                  <span className="text-[0.6875rem] font-medium">Cetak Struk</span>
                </button>
              )}

              {onOpenShiftHistory && (
                <button
                  type="button"
                  onClick={() => { onOpenShiftHistory(); setShowMenu(false); }}
                  className="flex flex-col items-center justify-center p-3 rounded-lg bg-surface-dim border border-outline-variant text-on-surface hover:bg-surface-container-high transition-colors cursor-pointer"
                >
                  <ReceiptText size={18} className="mb-1 text-on-surface-variant" aria-hidden="true" />
                  <span className="text-[0.6875rem] font-medium">Riwayat</span>
                </button>
              )}

              {userRole === 'owner' && (
                <Link
                  href="/pos/reports"
                  onClick={() => setShowMenu(false)}
                  className="flex flex-col items-center justify-center p-3 rounded-lg bg-surface-dim border border-outline-variant text-on-surface hover:bg-surface-container-high transition-colors cursor-pointer"
                >
                  <BarChart3 size={18} className="mb-1 text-on-surface-variant" aria-hidden="true" />
                  <span className="text-[0.6875rem] font-medium text-center leading-tight">Laporan Harian</span>
                </Link>
              )}

              {onToggleCalculator && (
                <button
                  type="button"
                  onClick={() => { onToggleCalculator(); setShowMenu(false); }}
                  className="flex flex-col items-center justify-center p-3 rounded-lg bg-surface-dim border border-outline-variant text-on-surface hover:bg-surface-container-high transition-colors cursor-pointer"
                >
                  <Calculator size={18} className="mb-1 text-on-surface-variant" aria-hidden="true" />
                  <span className="text-[0.6875rem] font-medium">Kalkulator</span>
                </button>
              )}

              {onToggleShortcuts && (
                <button
                  type="button"
                  onClick={() => { onToggleShortcuts(); setShowMenu(false); }}
                  className="flex flex-col items-center justify-center p-3 rounded-lg bg-surface-dim border border-outline-variant text-on-surface hover:bg-surface-container-high transition-colors cursor-pointer"
                >
                  <Keyboard size={18} className="mb-1 text-on-surface-variant" aria-hidden="true" />
                  <span className="text-[0.6875rem] font-medium">Pintasan</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => { onToggleTheme(); setShowMenu(false); }}
                className="flex flex-col items-center justify-center p-3 rounded-lg bg-surface-dim border border-outline-variant text-on-surface hover:bg-surface-container-high transition-colors cursor-pointer"
              >
                {theme === 'dark' ? <Sun size={18} className="mb-1 text-on-surface-variant" aria-hidden="true" /> : <Moon size={18} className="mb-1 text-on-surface-variant" aria-hidden="true" />}
                <span className="text-[0.6875rem] font-medium">{theme === 'dark' ? 'Mode Terang' : 'Mode Gelap'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  if (onRefreshData && mode === 'warung') {
                    onRefreshData();
                    setShowMenu(false);
                  } else {
                    window.location.reload();
                  }
                }}
                className="flex flex-col items-center justify-center p-3 rounded-lg bg-surface-dim border border-outline-variant text-on-surface hover:bg-surface-container-high transition-colors cursor-pointer"
              >
                <RefreshCw size={18} className="mb-1 text-on-surface-variant" aria-hidden="true" />
                <span className="text-[0.6875rem] font-medium">
                  {onRefreshData && mode === 'warung' ? 'Sinkron Stok' : 'Muat Ulang'}
                </span>
              </button>

              {activeSession && onCloseSession && (
                <button
                  type="button"
                  onClick={() => { onCloseSession(); setShowMenu(false); }}
                  className="flex flex-col items-center justify-center p-3 rounded-lg bg-surface-dim border border-error/30 text-error hover:bg-error-container transition-colors cursor-pointer"
                >
                  <LogOut size={18} className="mb-1" aria-hidden="true" />
                  <span className="text-[0.6875rem] font-medium">Tutup Shift</span>
                </button>
              )}
            </div>

            {outlets.length > 1 && onSwitchOutlet && (
              <div className="mt-3 pt-3 border-t border-outline-variant flex flex-col gap-2">
                <span className="text-xs font-semibold text-on-surface-variant flex items-center gap-1.5">
                  <Building2 size={13} aria-hidden="true" />
                  Cabang aktif
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {outlets.map(outlet => {
                    const isCurrent = outlet.id === activeOutletId;
                    return (
                      <button
                        key={outlet.id}
                        type="button"
                        disabled={switchingOutlet || isCurrent}
                        onClick={() => {
                          setShowMenu(false);
                          if (!isCurrent) onSwitchOutlet(outlet.id);
                        }}
                        className={`px-3 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                          isCurrent
                            ? 'bg-surface-container-high border-outline text-on-surface font-semibold'
                            : 'bg-surface-dim border-outline-variant text-on-surface-variant hover:text-on-surface'
                        }`}
                      >
                        <span className="min-w-0 truncate max-w-[11rem]" title={outlet.name}>{outlet.name}</span>
                        {isCurrent && <Check size={13} className="text-signal-teal shrink-0" aria-hidden="true" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="mt-3 pt-3 border-t border-outline-variant flex justify-between items-center">
              <span className="text-xs text-on-surface-variant font-medium">
                Peran:{' '}
                <strong className="text-on-surface">
                  {userRole === 'owner' ? 'Pemilik' : userRole === 'warehouse' ? 'Staf Gudang' : 'Kasir'}
                </strong>
              </span>
              <button
                type="button"
                onClick={() => {
                  setShowMenu(false);
                  onLogout();
                }}
                className="px-3.5 py-2 rounded-lg bg-error-container text-on-error-container text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <LogOut size={14} aria-hidden="true" />
                Keluar
              </button>
            </div>
        </div>
      </dialog>

      {/* Fixed Bottom Navigation Bar (Compact Shell: Phones Portrait & Touch Landscape) */}
      <nav
        id="mobile-bottom-nav"
        aria-label="Navigasi Mobile"
        className="pos-compact-only fixed bottom-0 inset-x-0 bg-surface-container-lowest border-t border-outline-variant flex items-center justify-around z-40 px-2"
      >
        {userRole === 'warehouse' ? (
          <button
            type="button"
            onClick={() => onModeChange('warehouse')}
            aria-current="page"
            aria-pressed
            className="flex flex-col items-center justify-center flex-1 min-h-11 py-1.5 rounded-lg transition-colors cursor-pointer text-on-surface font-semibold bg-surface-container-high"
          >
            <Boxes size={19} aria-hidden="true" />
            <span className="text-[0.6875rem] mt-0.5">Gudang</span>
          </button>
        ) : (
          <>
            {/* Mode Kasir / Warung */}
            <button
              type="button"
              onClick={() => onModeChange('warung')}
              aria-current={mode === 'warung' ? 'page' : undefined}
              aria-pressed={mode === 'warung'}
              className={`flex flex-col items-center justify-center flex-1 min-h-11 py-1.5 rounded-lg transition-colors cursor-pointer ${
                mode === 'warung'
                  ? 'text-on-surface font-semibold bg-surface-container-high'
                  : 'text-on-surface-variant hover:text-on-surface'
              }`}
            >
              <Store size={19} aria-hidden="true" />
              <span className="text-[0.6875rem] mt-0.5">Kasir</span>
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
                    ? 'text-on-surface font-semibold bg-surface-container-high'
                    : 'text-on-surface-variant hover:text-on-surface'
                }`}
              >
                <Shield size={19} aria-hidden="true" />
                <span className="text-[0.6875rem] mt-0.5">Admin</span>
              </button>
            )}
          </>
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
            showMenu ? 'text-on-surface bg-surface-container-high font-semibold' : 'text-on-surface-variant hover:text-on-surface'
          }`}
        >
          <Menu size={19} aria-hidden="true" />
          <span className="text-[0.6875rem] mt-0.5">Menu</span>
        </button>
      </nav>
    </>
  );
}
