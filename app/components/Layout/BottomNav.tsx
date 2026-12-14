"use client";

import type { CashSession } from '@/types/api';
import React, { useState } from 'react';
import { Store, Wallet, Shield, MessageSquareText, Menu, X, Printer, Calculator, Keyboard, House, Sun, Moon, LogOut, RefreshCw } from 'lucide-react';
import Link from 'next/link';

interface BottomNavProps {
  mode: 'warung' | 'agent' | 'admin';
  onModeChange: (mode: 'warung' | 'agent' | 'admin') => void;
  userRole?: string;
  onReprint?: () => void;
  onToggleAi?: () => void;
  onToggleShortcuts?: () => void;
  onToggleCalculator?: () => void;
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
  onCloseSession,
  activeSession,
  theme,
  onToggleTheme,
  onLogout,
}: BottomNavProps) {
  const [showMenu, setShowMenu] = useState(false);

  return (
    <>
      {/* Mobile Bottom Slide-up Menu Drawer */}
      {showMenu && (
        <div
          className="fixed inset-0 bg-black/55 backdrop-blur-xs z-[99] sm:hidden animate-in fade-in duration-150"
          onClick={() => setShowMenu(false)}
        >
          <div
            className="fixed bottom-16 inset-x-0 bg-surface-container-lowest border-t border-outline-variant rounded-t-2xl p-4 z-[100] animate-in slide-in-from-bottom duration-150"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex justify-between items-center pb-3 border-b border-outline-variant mb-3">
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-primary" />
                <h3 className="font-heading font-bold text-sm text-on-surface">Menu Operasional</h3>
              </div>
              <button
                onClick={() => setShowMenu(false)}
                aria-label="Tutup menu operasional"
                className="p-1.5 text-on-surface-variant hover:text-on-surface rounded-lg bg-surface-container-low cursor-pointer"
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
                onClick={() => { onReprint?.(); setShowMenu(false); }}
                disabled={!onReprint}
                className="flex flex-col items-center justify-center p-3 rounded-xl bg-surface-dim border border-outline-variant text-on-surface hover:bg-surface-container-high disabled:opacity-40 transition-colors cursor-pointer"
              >
                <Printer size={20} className="mb-1 text-primary" />
                <span className="text-[11px] font-semibold">Cetak Struk</span>
              </button>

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
              <span className="text-[11px] text-on-surface-variant font-medium">
                Sesi: <strong className="text-on-surface capitalize">{userRole || 'Cashier'}</strong>
              </span>
              <button
                onClick={onLogout}
                className="px-3 py-1.5 rounded-lg bg-error-container text-on-error-container text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <LogOut size={14} />
                Keluar
              </button>
            </div>
          </div>
        </div>
      )}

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
          onClick={() => onModeChange('warung')}
          aria-pressed={mode === 'warung'}
          className={`flex flex-col items-center justify-center flex-1 py-1.5 rounded-lg transition-colors cursor-pointer ${
            mode === 'warung'
              ? 'text-on-primary-container font-bold bg-primary-container'
              : 'text-on-surface-variant hover:text-on-surface'
          }`}
        >
          <Store size={20} />
          <span className="text-[10px] mt-0.5">Kasir</span>
        </button>

        {/* Mode Agent */}
        <button
          onClick={() => onModeChange('agent')}
          aria-pressed={mode === 'agent'}
          className={`flex flex-col items-center justify-center flex-1 py-1.5 rounded-lg transition-colors cursor-pointer ${
            mode === 'agent'
              ? 'text-white font-bold bg-[#044A4D]'
              : 'text-on-surface-variant hover:text-on-surface'
          }`}
        >
          <Wallet size={20} />
          <span className="text-[10px] mt-0.5">Agent</span>
        </button>

        {/* Mode Admin (Owner Only) */}
        {userRole === 'owner' && (
          <button
            onClick={() => onModeChange('admin')}
            aria-pressed={mode === 'admin'}
            className={`flex flex-col items-center justify-center flex-1 py-1.5 rounded-lg transition-colors cursor-pointer ${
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
          onClick={() => setShowMenu(prev => !prev)}
          className={`flex flex-col items-center justify-center flex-1 py-1.5 rounded-lg transition-colors cursor-pointer ${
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
