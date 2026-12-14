import { useDeferredEffect } from '@/lib/useDeferredEffect';
import type { CashSession } from '@/types/api';
import React, { useEffect, useState, useCallback } from 'react';
import { RefreshCw, Printer, BarChart3, Sun, Moon, LogOut, MessageSquareText, Keyboard, Calculator } from 'lucide-react';
import { useRouter } from 'next/navigation';
import NetworkStatusModal from '@/components/pos/NetworkStatusModal';
import BottomNav from '@/components/Layout/BottomNav';
import FahinexLogo from '@/components/brand/FahinexLogo';
import Link from 'next/link';
import { clearMobileSnapshot } from '@/lib/mobile-snapshot';

type AppShellProps = {
  children: React.ReactNode;
  mode: 'warung' | 'agent' | 'admin';
  onModeChange: (mode: 'warung' | 'agent' | 'admin') => void;
  userRole?: string;
  onReprint?: () => void;
  activeSession?: CashSession | null;
  onCloseSession?: () => void;
  isAiOpen?: boolean;
  onToggleAi?: () => void;
  isShortcutsOpen?: boolean;
  onToggleShortcuts?: () => void;
  isCalculatorOpen?: boolean;
  onToggleCalculator?: () => void;
  onCancel?: () => void;
};

export default function AppShell({
  children,
  mode,
  onModeChange,
  userRole,
  onReprint,
  activeSession,
  onCloseSession,
  isAiOpen = false,
  onToggleAi,
  isShortcutsOpen = false,
  onToggleShortcuts,
  isCalculatorOpen = false,
  onToggleCalculator,
  onCancel,
}: AppShellProps) {
  const [time, setTime] = useState<string>('');
  const [theme, setTheme] = useState<'light' | 'dark'>('dark');
  const [showUserDropdown, setShowUserDropdown] = useState(false);
  const [isOnline, setIsOnline] = useState<boolean>(true);
  const [showNetworkModal, setShowNetworkModal] = useState<boolean>(false);
  const router = useRouter();

  useDeferredEffect(() => {
    if (typeof window !== 'undefined') {
      setIsOnline(navigator.onLine);
      const handleOnline = () => setIsOnline(true);
      const handleOffline = () => setIsOnline(false);
      window.addEventListener('online', handleOnline);
      window.addEventListener('offline', handleOffline);
      return () => {
        window.removeEventListener('online', handleOnline);
        window.removeEventListener('offline', handleOffline);
      };
    }
  }, []);

  const handleLogout = useCallback(async () => {
    try {
      const res = await fetch('/api/auth/logout', { method: 'POST' });
      if (res.ok) {
        clearMobileSnapshot();
        router.push('/login');
        router.refresh();
      }
    } catch (err) {
      console.error('Gagal logout:', err);
    }
  }, [router]);

  useEffect(() => {
    if (!showUserDropdown) return;
    const handleClose = () => setShowUserDropdown(false);
    window.addEventListener('click', handleClose);
    return () => window.removeEventListener('click', handleClose);
  }, [showUserDropdown]);

  useEffect(() => {
    const isCurrentlyDark = document.documentElement.classList.contains('dark');
    const savedTheme = localStorage.getItem('theme') as 'light' | 'dark' | null;
    const resolvedTheme = savedTheme ?? (isCurrentlyDark ? 'dark' : 'dark');
    const timer = setTimeout(() => {
      setTheme(resolvedTheme);
      document.documentElement.classList.toggle('dark', resolvedTheme === 'dark');
      document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', resolvedTheme);
    }, 0);
    const handleStorage = (e: StorageEvent) => {
      if (e.key === 'theme') {
        const next: 'light' | 'dark' = e.newValue === 'light' ? 'light' : 'dark';
        setTheme(next);
        document.documentElement.classList.toggle('dark', next === 'dark');
        document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', next);
      }
    };
    window.addEventListener('storage', handleStorage);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  const toggleTheme = useCallback(() => {
    const nextTheme = theme === 'dark' ? 'light' : 'dark';
    setTheme(nextTheme);
    try {
      localStorage.setItem('theme', nextTheme);
    } catch { /* ignore storage restrictions */ }
    document.documentElement.classList.toggle('dark', nextTheme === 'dark');
    document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', nextTheme);
  }, [theme]);

  useEffect(() => {
    const updateTime = () => {
      const now = new Date();
      const timeString = now.toLocaleTimeString('en-US', { hour12: false });
      const dateOptions: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' };
      const dateString = now.toLocaleDateString('en-GB', dateOptions);
      setTime(`${timeString} | ${dateString}`);
    };

    updateTime();
    const interval = setInterval(updateTime, 1000);
    return () => clearInterval(interval);
  }, []);

  return (
    <div id="pos-main-layout" role="application" className="bg-background text-on-background h-[100dvh] w-[100dvw] overflow-hidden flex flex-col select-none">

      {/* Top Navigation Header */}
      <header id="pos-header" role="banner" className="bg-surface-container flex justify-between items-center w-full px-3 sm:px-5 h-14 sm:h-16 border-b border-outline-variant shrink-0 z-50 transition-colors duration-150">
        <div className="flex items-center gap-3 sm:gap-5 min-w-0">
          {/* Fahinex Brand Lockup + Merchant Context */}
          <div id="brand-identity" className="flex items-center gap-2.5 sm:gap-3.5 shrink-0">
            <FahinexLogo variant="horizontal" tone="auto" size="sm" className="hidden sm:inline-flex" />
            <FahinexLogo variant="mark" tone="auto" size="sm" className="sm:hidden" />

            <div className="h-6 w-px bg-outline-variant" aria-hidden="true" />

            <div className="flex flex-col">
              <div className="flex items-center gap-2">
                <h1 id="brand-title" className="font-heading text-xs sm:text-[13px] font-bold tracking-[-0.01em] text-on-surface leading-none whitespace-nowrap">
                  Warung Rafilah
                </h1>
                <button
                  id="system-online-badge"
                  onClick={() => setShowNetworkModal(true)}
                  title="Klik untuk lihat Diagnostic Monitoring Status"
                  className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-semibold leading-none cursor-pointer transition-colors border ${
                    isOnline
                      ? 'bg-success-container text-on-success-container border-success/25 hover:border-success/50'
                      : 'bg-warning-container text-on-warning-container border-warning/25 hover:border-warning/50'
                  }`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full mr-1.5 ${isOnline ? 'bg-success' : 'bg-warning'}`} />
                  <span className="hidden sm:inline">{isOnline ? 'Jaringan aktif' : 'Tanpa jaringan'}</span>
                  <span className="sm:hidden">{isOnline ? 'Online' : 'Offline'}</span>
                </button>
              </div>
              <span className="text-[10px] text-on-surface-variant font-medium mt-0.5 leading-none">
                Kasir &amp; Operasional
              </span>
            </div>
          </div>

          <div className="hidden sm:block h-6 w-px bg-outline-variant" aria-hidden="true" />

          {/* Distinct Monochromatic Mode Switcher Tabs (Desktop/Tablet >= 640px) */}
          <nav id="pos-mode-navigation" aria-label="Mode Aplikasi Kasir" className="hidden sm:flex bg-surface-container-low border border-outline-variant rounded-[10px] p-0.5 gap-1">
            <button
              id="btn-mode-warung"
              aria-pressed={mode === 'warung'}
              onClick={() => onModeChange('warung')}
              className={`px-3 py-1.5 rounded-lg flex items-center gap-2 text-xs font-semibold transition-colors cursor-pointer ${
                mode === 'warung'
                  ? 'bg-primary text-on-primary'
                  : 'text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high'
              }`}
            >
              <kbd className={`px-1.5 py-0.5 text-[10px] font-mono rounded ${mode === 'warung' ? 'bg-[#044A4D] text-white dark:bg-[#06181A] dark:text-[#5EEAD4]' : 'bg-surface-container-high text-on-surface-variant'}`}>
                F1
              </kbd>
              Warung
            </button>
            <button
              id="btn-mode-agent"
              aria-pressed={mode === 'agent'}
              onClick={() => onModeChange('agent')}
              className={`px-3 py-1.5 rounded-lg flex items-center gap-2 text-xs font-semibold transition-colors cursor-pointer ${
                mode === 'agent'
                  ? 'bg-[#044A4D] dark:bg-[#15171C] text-white ring-1 ring-signal-teal'
                  : 'text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high'
              }`}
            >
              <kbd className={`px-1.5 py-0.5 text-[10px] font-mono rounded ${mode === 'agent' ? 'bg-signal-teal text-[#0F172A]' : 'bg-surface-container-high text-on-surface-variant'}`}>
                F2
              </kbd>
              Agent
            </button>
            {userRole === 'owner' && (
              <button
                id="btn-mode-admin"
                aria-pressed={mode === 'admin'}
                onClick={() => onModeChange('admin')}
                className={`px-3 py-1.5 rounded-lg flex items-center gap-2 text-xs font-semibold transition-colors cursor-pointer ${
                  mode === 'admin'
                    ? 'bg-[#0F172A] text-white dark:bg-surface-container-highest dark:text-on-surface dark:ring-1 dark:ring-outline'
                    : 'text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high'
                }`}
              >
                <kbd className={`px-1.5 py-0.5 text-[10px] font-mono rounded ${mode === 'admin' ? 'bg-white/15 text-white' : 'bg-surface-container-high text-on-surface-variant'}`}>
                  F3
                </kbd>
                Admin
              </button>
            )}
          </nav>
        </div>

        {/* Right Section Tools */}
        <div id="header-tools-actions" className="flex items-center gap-2 sm:gap-2.5 shrink-0">
          <time id="pos-header-clock" className="hidden md:block font-mono text-on-surface-variant text-xs font-medium bg-surface-dim px-2.5 py-1.5 rounded-lg border border-outline-variant">
            {time}
          </time>

          <div className="hidden md:block h-5 w-px bg-outline-variant" aria-hidden="true" />

          <div id="header-utility-buttons" className="hidden sm:flex items-center gap-1 text-on-surface-variant">
            <button
              id="btn-toggle-theme"
              onClick={toggleTheme}
              className="p-2 hover:bg-surface-container-high rounded-lg hover:text-on-surface transition-colors cursor-pointer flex items-center justify-center"
              title={theme === 'dark' ? 'Mode Terang' : 'Mode Gelap'}
              aria-label="Ganti Tema Warna"
            >
              {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
            </button>
            <button
              id="btn-refresh-app"
              onClick={() => window.location.reload()}
              className="p-2 hover:bg-surface-container-high rounded-lg hover:text-on-surface transition-colors cursor-pointer flex items-center justify-center"
              title="Refresh"
              aria-label="Refresh Halaman"
            >
              <RefreshCw size={16} />
            </button>
            <button
              id="btn-reprint-receipt"
              onClick={onReprint}
              disabled={!onReprint}
              className="p-2 hover:bg-surface-container-high rounded-lg hover:text-on-surface transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed flex items-center justify-center"
              title="Print Struk [F10]"
              aria-label="Print Struk Transaksi Terakhir"
            >
              <Printer size={16} />
            </button>
            {userRole === 'owner' && (
              <button
                id="btn-daily-reports"
                onClick={() => router.push('/pos/reports')}
                className="p-2 hover:bg-surface-container-high rounded-lg hover:text-on-surface transition-colors cursor-pointer flex items-center justify-center"
                title="Laporan Harian"
                aria-label="Buka Laporan Harian"
              >
                <BarChart3 size={16} />
              </button>
            )}
            {onToggleShortcuts && (
              <button
                id="btn-toggle-shortcuts"
                onClick={onToggleShortcuts}
                className={`p-2 rounded-lg transition-colors cursor-pointer flex items-center justify-center ${
                  isShortcutsOpen ? 'bg-primary text-on-primary' : 'hover:bg-surface-container-high hover:text-on-surface'
                }`}
                title="Shortcuts [F8]"
                aria-label="Daftar Pintasan Keyboard"
              >
                <Keyboard size={16} />
              </button>
            )}
            {onToggleCalculator && (
              <button
                id="btn-toggle-calculator"
                onClick={onToggleCalculator}
                className={`p-2 rounded-lg transition-colors cursor-pointer flex items-center justify-center ${
                  isCalculatorOpen ? 'bg-primary text-on-primary' : 'hover:bg-surface-container-high hover:text-on-surface'
                }`}
                title="Kalkulator [Alt + C]"
                aria-label="Buka Kalkulator Kasir"
              >
                <Calculator size={16} />
              </button>
            )}
            {userRole === 'owner' && onToggleAi && (
              <button
                id="btn-toggle-ai"
                onClick={onToggleAi}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer flex items-center gap-1.5 border ${
                  isAiOpen
                    ? 'bg-[#044A4D] text-white border-signal-teal'
                    : 'bg-primary-container text-on-primary-container border-signal-teal/40 hover:border-signal-teal'
                }`}
                title="Velo — Asisten Operasional [F6]"
                aria-label="Buka Asisten Operasional Velo"
              >
                <MessageSquareText size={15} />
                <span className="hidden xl:inline">Velo</span>
              </button>
            )}
          </div>

          {activeSession && onCloseSession && (
            <>
              <div className="h-5 w-px bg-outline-variant" aria-hidden="true" />
              <button
                id="btn-close-shift"
                onClick={onCloseSession}
                className="px-3 py-1.5 bg-surface-container-lowest hover:bg-surface-container-high border border-outline-variant text-on-surface text-xs font-semibold rounded-lg flex items-center gap-1.5 transition-colors cursor-pointer"
                title="Tutup Shift"
              >
                <LogOut size={14} />
                Tutup Shift
              </button>
            </>
          )}

          <div className="h-5 w-px bg-outline-variant" aria-hidden="true" />

          <div id="user-profile-menu" className="relative">
            <button
              id="btn-user-dropdown-toggle"
              aria-label="Menu akun"
              onClick={(e) => { e.stopPropagation(); setShowUserDropdown(prev => !prev); }}
              className="flex items-center gap-2 bg-surface-dim border border-outline-variant rounded-full pl-1.5 pr-3 py-1 hover:border-signal-teal transition-colors cursor-pointer"
              aria-haspopup="menu"
              aria-expanded={showUserDropdown}
            >
              <div className="w-6 h-6 rounded-full bg-primary text-on-primary flex items-center justify-center font-bold text-[10px]">
                {userRole === 'owner' ? 'OW' : 'CA'}
              </div>
              <span className="font-semibold text-xs text-on-surface capitalize">{userRole || 'Cashier'}</span>
            </button>

            {showUserDropdown && (
              <div id="user-dropdown-menu" role="menu" className="absolute right-0 mt-2 w-48 bg-surface-container-lowest border border-outline-variant rounded-xl py-1.5 z-50 shadow-sm">
                <Link href="/mobile" role="menuitem" className="block px-4 py-2.5 text-sm text-on-surface hover:bg-surface-container-low transition-colors">
                  Operasional mobile
                </Link>
                <button
                  id="btn-logout"
                  role="menuitem"
                  onClick={handleLogout}
                  className="w-full flex items-center gap-2.5 px-4 py-2.5 text-left hover:bg-error-container hover:text-on-error-container text-on-surface-variant text-sm font-medium transition-colors cursor-pointer"
                >
                  <LogOut size={14} />
                  <span>Keluar (Logout)</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Main Content Workspace */}
      <main id="pos-main-content" role="main" className="flex-1 min-h-0 flex overflow-hidden p-2 sm:p-3.5 pb-20 sm:pb-3.5 gap-2 sm:gap-3.5">
        {children}
      </main>

      {/* Mobile Bottom Navigation (<640px) */}
      <BottomNav
        mode={mode}
        onModeChange={onModeChange}
        userRole={userRole}
        onReprint={onReprint}
        onToggleAi={onToggleAi}
        onToggleShortcuts={onToggleShortcuts}
        onToggleCalculator={onToggleCalculator}
        onCloseSession={onCloseSession}
        activeSession={activeSession}
        theme={theme}
        onToggleTheme={toggleTheme}
        onLogout={handleLogout}
      />

      {/* Footer Hotkey Status Bar (Desktop/Tablet >= 640px) */}
      <footer id="pos-footer" role="contentinfo" aria-label="Status Pintasan Keyboard" className="hidden sm:flex bg-surface-container border-t border-outline-variant h-10 shrink-0 items-center justify-between px-4 z-50">
        <nav id="footer-shortcut-list" aria-label="Pintasan Tombol Cepat" className="flex items-center gap-5 text-on-surface-variant text-xs font-medium">
          <button id="btn-footer-f1" onClick={() => onModeChange('warung')} className="hover:text-on-surface transition-colors flex items-center gap-1.5 cursor-pointer">
            <kbd className="bg-surface-container-low border border-outline-variant px-1.5 py-0.5 rounded font-mono font-bold text-on-surface text-[11px]">F1</kbd> Warung
          </button>
          <button id="btn-footer-f2" onClick={() => onModeChange('agent')} className="hover:text-on-surface transition-colors flex items-center gap-1.5 cursor-pointer">
            <kbd className="bg-surface-container-low border border-outline-variant px-1.5 py-0.5 rounded font-mono font-bold text-on-surface text-[11px]">F2</kbd> Agent
          </button>
          {userRole === 'owner' ? (
            <button id="btn-footer-f3" onClick={() => onModeChange('admin')} className="hover:text-on-surface transition-colors flex items-center gap-1.5 cursor-pointer">
              <kbd className="bg-surface-container-low border border-outline-variant px-1.5 py-0.5 rounded font-mono font-bold text-on-surface text-[11px]">F3</kbd> Admin
            </button>
          ) : (
            <button
              id="btn-footer-f3-discount"
              onClick={() => {
                const discountInput = document.getElementById('input-discount') as HTMLInputElement | null;
                if (discountInput) {
                  discountInput.focus();
                  discountInput.select();
                }
              }}
              className="hover:text-on-surface transition-colors flex items-center gap-1.5 cursor-pointer"
            >
              <kbd className="bg-surface-container-low border border-outline-variant px-1.5 py-0.5 rounded font-mono font-bold text-on-surface text-[11px]">F3</kbd> Diskon
            </button>
          )}
          <button
            id="btn-footer-f10"
            onClick={onReprint}
            disabled={!onReprint}
            className="hover:text-on-surface transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-30"
          >
            <kbd className="bg-surface-container-low border border-outline-variant px-1.5 py-0.5 rounded font-mono font-bold text-on-surface text-[11px]">F10</kbd> Cetak Ulang
          </button>
          <button
            id="btn-footer-esc"
            onClick={onCancel}
            disabled={!onCancel}
            className="hover:text-on-surface transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-30"
          >
            <kbd className="bg-surface-container-low border border-outline-variant px-1.5 py-0.5 rounded font-mono font-bold text-on-surface text-[11px]">ESC</kbd> Batal
          </button>
        </nav>
        <div id="app-version-indicator" className="font-mono text-[11px] text-outline">
          Fahinex POS · v2.4.0
        </div>
      </footer>

      {/* Connectivity Diagnostic Modal */}
      <NetworkStatusModal
        isOpen={showNetworkModal}
        onClose={() => setShowNetworkModal(false)}
        isOnline={isOnline}
      />
    </div>
  );
}
