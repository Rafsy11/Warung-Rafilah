import { useDeferredEffect } from '@/lib/useDeferredEffect';
import type { CashSession } from '@/types/api';
import type { PosMode } from '@/lib/pos/mode';
import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  RefreshCw,
  Printer,
  BarChart3,
  Sun,
  Moon,
  LogOut,
  MessageSquareText,
  Keyboard,
  Calculator,
  SlidersHorizontal,
  ChevronDown,
  ReceiptText,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import BottomNav from '@/components/layout/BottomNav';
import FahinexLogo from '@/components/brand/FahinexLogo';
import Link from 'next/link';
import { clearMobileSnapshot } from '@/lib/mobile-snapshot';
import { useToast } from '@/components/ui/ToastProvider';
import { useStoreSettings } from '@/components/providers/StoreSettingsProvider';

type AppShellProps = {
  children: React.ReactNode;
  mode: PosMode;
  onModeChange: (mode: PosMode) => void;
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
  onOpenShiftHistory?: () => void;
  onCancel?: () => void;
};

function getEnabledMenuItems(menuEl: HTMLElement | null): HTMLElement[] {
  if (!menuEl) return [];
  return Array.from(menuEl.querySelectorAll<HTMLElement>('[role="menuitem"]')).filter((item) => {
    const btn = item as HTMLButtonElement;
    return !btn.disabled && item.getAttribute('aria-disabled') !== 'true';
  });
}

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
  onOpenShiftHistory,
  onCancel,
}: AppShellProps) {
  const [time, setTime] = useState<string>('');
  const [theme, setTheme] = useState<'light' | 'dark'>('dark');
  const [showUtilityMenu, setShowUtilityMenu] = useState(false);
  const [showUserDropdown, setShowUserDropdown] = useState(false);

  const router = useRouter();
  const { showToast } = useToast();
  const { settings: storeSettings } = useStoreSettings();

  const wasOnlineRef = useRef<boolean | null>(null);
  const utilityContainerRef = useRef<HTMLDivElement>(null);
  const utilityBtnRef = useRef<HTMLButtonElement>(null);
  const utilityMenuRef = useRef<HTMLDivElement>(null);
  const userContainerRef = useRef<HTMLDivElement>(null);
  const userBtnRef = useRef<HTMLButtonElement>(null);
  const userMenuRef = useRef<HTMLDivElement>(null);
  const focusFirstMenuRef = useRef<'utility' | 'user' | null>(null);

  useDeferredEffect(() => {
    if (typeof window === 'undefined') return;
    wasOnlineRef.current = navigator.onLine;

    const handleOnline = () => {
      if (wasOnlineRef.current === false) {
        showToast('Koneksi jaringan tersambung kembali.', 'success');
      }
      wasOnlineRef.current = true;
    };

    const handleOffline = () => {
      if (wasOnlineRef.current !== false) {
        showToast('Koneksi jaringan terputus. Pastikan server kasir lokal tetap aktif.', 'warning');
      }
      wasOnlineRef.current = false;
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [showToast]);

  const handleLogout = useCallback(async () => {
    setShowUserDropdown(false);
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

  const closeMenus = useCallback(
    (restoreFocusTo?: 'utility' | 'user' | null) => {
      setShowUtilityMenu(false);
      setShowUserDropdown(false);
      if (restoreFocusTo === 'utility') {
        utilityBtnRef.current?.focus();
      } else if (restoreFocusTo === 'user') {
        userBtnRef.current?.focus();
      }
    },
    []
  );

  // Outside pointer click closes any open header menu
  useEffect(() => {
    if (!showUtilityMenu && !showUserDropdown) return;
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (showUtilityMenu && utilityContainerRef.current && !utilityContainerRef.current.contains(target)) {
        setShowUtilityMenu(false);
      }
      if (showUserDropdown && userContainerRef.current && !userContainerRef.current.contains(target)) {
        setShowUserDropdown(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [showUtilityMenu, showUserDropdown]);

  // Coordinate Escape / custom close event with capture-phase hotkeys
  useEffect(() => {
    const handleCloseEvent = () => {
      if (showUtilityMenu) {
        closeMenus('utility');
      } else if (showUserDropdown) {
        closeMenus('user');
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (!showUtilityMenu && !showUserDropdown) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        handleCloseEvent();
      }
    };

    window.addEventListener('pos-close-header-menus', handleCloseEvent);
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('pos-close-header-menus', handleCloseEvent);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [showUtilityMenu, showUserDropdown, closeMenus]);

  // Sync top-layer Popover API state + focus first enabled item when opened via keyboard
  useEffect(() => {
    const el = utilityMenuRef.current;
    if (el && typeof el.showPopover === 'function') {
      try {
        if (showUtilityMenu && !el.matches(':popover-open')) el.showPopover();
        else if (!showUtilityMenu && el.matches(':popover-open')) el.hidePopover();
      } catch { /* fallback positioning handles non-popover runtimes */ }
    }
    if (showUtilityMenu && focusFirstMenuRef.current === 'utility') {
      focusFirstMenuRef.current = null;
      requestAnimationFrame(() => {
        const items = getEnabledMenuItems(utilityMenuRef.current);
        items[0]?.focus();
      });
    }
  }, [showUtilityMenu]);

  useEffect(() => {
    const el = userMenuRef.current;
    if (el && typeof el.showPopover === 'function') {
      try {
        if (showUserDropdown && !el.matches(':popover-open')) el.showPopover();
        else if (!showUserDropdown && el.matches(':popover-open')) el.hidePopover();
      } catch { /* fallback positioning handles non-popover runtimes */ }
    }
    if (showUserDropdown && focusFirstMenuRef.current === 'user') {
      focusFirstMenuRef.current = null;
      requestAnimationFrame(() => {
        const items = getEnabledMenuItems(userMenuRef.current);
        items[0]?.focus();
      });
    }
  }, [showUserDropdown]);

  const handleTriggerKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLButtonElement>, menu: 'utility' | 'user') => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        focusFirstMenuRef.current = menu;
        if (menu === 'utility') {
          setShowUserDropdown(false);
          if (showUtilityMenu) {
            focusFirstMenuRef.current = null;
            getEnabledMenuItems(utilityMenuRef.current)[0]?.focus();
          } else {
            setShowUtilityMenu(true);
          }
        } else {
          setShowUtilityMenu(false);
          if (showUserDropdown) {
            focusFirstMenuRef.current = null;
            getEnabledMenuItems(userMenuRef.current)[0]?.focus();
          } else {
            setShowUserDropdown(true);
          }
        }
      }
    },
    [showUtilityMenu, showUserDropdown]
  );

  const handleMenuKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>, menu: 'utility' | 'user') => {
      const menuEl = menu === 'utility' ? utilityMenuRef.current : userMenuRef.current;
      const items = getEnabledMenuItems(menuEl);
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeMenus(menu);
        return;
      }
      if (e.key === 'Tab') {
        setShowUtilityMenu(false);
        setShowUserDropdown(false);
        return;
      }
      if (items.length === 0) return;

      const currentIdx = items.indexOf(document.activeElement as HTMLElement);
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        const nextIdx = currentIdx < 0 ? 0 : (currentIdx + 1) % items.length;
        items[nextIdx]?.focus();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        const prevIdx = currentIdx <= 0 ? items.length - 1 : currentIdx - 1;
        items[prevIdx]?.focus();
      } else if (e.key === 'Home') {
        e.preventDefault();
        items[0]?.focus();
      } else if (e.key === 'End') {
        e.preventDefault();
        items[items.length - 1]?.focus();
      }
    },
    [closeMenus]
  );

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

            <div className="flex flex-col min-w-0">
              <h1 id="brand-title" className="font-heading text-xs sm:text-[13px] font-bold tracking-[-0.01em] text-on-surface leading-none whitespace-nowrap truncate max-w-[140px] sm:max-w-[200px]">
                {storeSettings.store_name}
              </h1>
              <span className="text-[10px] text-on-surface-variant font-medium mt-0.5 leading-none truncate max-w-[140px] sm:max-w-[200px]">
                {storeSettings.store_subtitle}
              </span>
            </div>
          </div>

          <div className="hidden sm:block h-6 w-px bg-outline-variant" aria-hidden="true" />

          {/* Monochromatic Mode Switcher Tabs (Desktop/Tablet >= 640px) */}
          <nav id="pos-mode-navigation" aria-label="Mode Aplikasi Kasir" className="hidden sm:flex bg-surface-container-low border border-outline-variant rounded-[10px] p-0.5 gap-1">
            <button
              id="btn-mode-warung"
              type="button"
              aria-current={mode === 'warung' ? 'page' : undefined}
              aria-pressed={mode === 'warung'}
              onClick={() => onModeChange('warung')}
              className={`px-3 py-1.5 rounded-lg flex items-center gap-2 text-xs font-semibold transition-colors cursor-pointer ${
                mode === 'warung'
                  ? 'bg-primary text-on-primary'
                  : 'text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high'
              }`}
            >
              {userRole === 'owner' && (
                <kbd className={`px-1.5 py-0.5 text-[10px] font-mono rounded ${mode === 'warung' ? 'bg-[#044A4D] text-white dark:bg-[#06181A] dark:text-[#5EEAD4]' : 'bg-surface-container-high text-on-surface-variant'}`}>
                  F1
                </kbd>
              )}
              Kasir
            </button>
            {userRole === 'owner' && (
              <button
                id="btn-mode-admin"
                type="button"
                aria-current={mode === 'admin' ? 'page' : undefined}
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
        <div
          id="header-tools-actions"
          data-header-menu-open={showUtilityMenu || showUserDropdown ? 'true' : undefined}
          className="flex items-center gap-2 sm:gap-2.5 shrink-0"
        >
          <time id="pos-header-clock" className="hidden md:block font-mono text-on-surface-variant text-xs font-medium bg-surface-dim px-2.5 py-1.5 rounded-lg border border-outline-variant">
            {time}
          </time>

          <div className="hidden md:block h-5 w-px bg-outline-variant" aria-hidden="true" />

          {/* Direct Control 1: Velo AI (Owner-only) */}
          {userRole === 'owner' && onToggleAi && (
            <button
              id="btn-toggle-ai"
              type="button"
              onClick={onToggleAi}
              aria-pressed={isAiOpen}
              className={`hidden sm:flex px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer items-center gap-1.5 border ${
                isAiOpen
                  ? 'bg-[#044A4D] text-white border-signal-teal'
                  : 'bg-primary-container text-on-primary-container border-signal-teal/40 hover:border-signal-teal'
              }`}
              title="Velo — Asisten Operasional [F6]"
              aria-label="Buka Asisten Operasional Velo"
            >
              <MessageSquareText size={15} aria-hidden="true" />
              <span className="hidden xl:inline">Velo</span>
            </button>
          )}

          {/* Consolidated Utility Menu (Alat) */}
          <div ref={utilityContainerRef} id="utility-menu-container" className="hidden sm:flex relative">
            <button
              ref={utilityBtnRef}
              id="btn-utility-menu"
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setShowUserDropdown(false);
                if (!showUtilityMenu && e.detail === 0) {
                  focusFirstMenuRef.current = 'utility';
                }
                setShowUtilityMenu((prev) => !prev);
              }}
              onKeyDown={(e) => handleTriggerKeyDown(e, 'utility')}
              aria-haspopup="menu"
              aria-expanded={showUtilityMenu}
              aria-controls="utility-menu-popover"
              aria-label="Alat dan Pengaturan"
              title="Alat & Pintasan"
              className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer flex items-center gap-1.5 border ${
                showUtilityMenu
                  ? 'bg-surface-container-highest text-on-surface border-signal-teal'
                  : 'bg-surface-container-lowest text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high border-outline-variant'
              }`}
            >
              <SlidersHorizontal size={15} aria-hidden="true" />
              <span className="hidden lg:inline">Alat</span>
              <ChevronDown
                size={13}
                aria-hidden="true"
                className={`transition-transform duration-150 ${showUtilityMenu ? 'rotate-180' : ''}`}
              />
            </button>

            {showUtilityMenu && (
              <div
                ref={utilityMenuRef}
                id="utility-menu-popover"
                popover="manual"
                role="menu"
                aria-labelledby="btn-utility-menu"
                onKeyDown={(e) => handleMenuKeyDown(e, 'utility')}
                className="fahinex-popover-menu w-60 z-50"
              >
                <button
                  id="btn-toggle-theme"
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    toggleTheme();
                    closeMenus('utility');
                  }}
                  className="w-full flex items-center justify-between gap-2.5 px-3.5 py-2.5 text-left text-sm text-on-surface hover:bg-surface-container-low transition-colors cursor-pointer"
                >
                  <span className="flex items-center gap-2.5">
                    {theme === 'dark' ? (
                      <Sun size={15} className="text-warning" aria-hidden="true" />
                    ) : (
                      <Moon size={15} className="text-secondary" aria-hidden="true" />
                    )}
                    <span>{theme === 'dark' ? 'Mode Terang' : 'Mode Gelap'}</span>
                  </span>
                </button>

                <button
                  id="btn-reprint-receipt"
                  type="button"
                  role="menuitem"
                  disabled={!onReprint}
                  onClick={() => {
                    onReprint?.();
                    closeMenus();
                  }}
                  className="w-full flex items-center justify-between gap-2.5 px-3.5 py-2.5 text-left text-sm text-on-surface hover:bg-surface-container-low transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <span className="flex items-center gap-2.5">
                    <Printer size={15} className="text-primary" aria-hidden="true" />
                    <span>Cetak Struk</span>
                  </span>
                  <kbd aria-hidden="true" className="px-1.5 py-0.5 text-[10px] font-mono rounded bg-surface-container-high text-on-surface-variant">
                    F10
                  </kbd>
                </button>

                {onOpenShiftHistory && (
                  <button
                    id="btn-shift-history"
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onOpenShiftHistory();
                      setShowUtilityMenu(false);
                    }}
                    className="w-full flex items-center justify-between gap-2.5 px-3.5 py-2.5 text-left text-sm text-on-surface hover:bg-surface-container-low transition-colors cursor-pointer"
                  >
                    <span className="flex items-center gap-2.5">
                      <ReceiptText size={15} className="text-primary" aria-hidden="true" />
                      <span>Riwayat Transaksi</span>
                    </span>
                  </button>
                )}

                {userRole === 'owner' && (
                  <Link
                    id="btn-daily-reports"
                    href="/pos/reports"
                    role="menuitem"
                    onClick={() => setShowUtilityMenu(false)}
                    className="w-full flex items-center justify-between gap-2.5 px-3.5 py-2.5 text-sm text-on-surface hover:bg-surface-container-low transition-colors"
                  >
                    <span className="flex items-center gap-2.5">
                      <BarChart3 size={15} className="text-signal-teal" aria-hidden="true" />
                      <span>Laporan Harian</span>
                    </span>
                  </Link>
                )}

                {onToggleCalculator && (
                  <button
                    id="btn-toggle-calculator"
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onToggleCalculator();
                      setShowUtilityMenu(false);
                    }}
                    className={`w-full flex items-center justify-between gap-2.5 px-3.5 py-2.5 text-left text-sm transition-colors cursor-pointer ${
                      isCalculatorOpen
                        ? 'bg-primary-container text-on-primary-container font-semibold'
                        : 'text-on-surface hover:bg-surface-container-low'
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Calculator size={15} aria-hidden="true" />
                      <span>Kalkulator</span>
                    </span>
                    <kbd aria-hidden="true" className="px-1.5 py-0.5 text-[10px] font-mono rounded bg-surface-container-high text-on-surface-variant">
                      Alt+C
                    </kbd>
                  </button>
                )}

                {onToggleShortcuts && (
                  <button
                    id="btn-toggle-shortcuts"
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onToggleShortcuts();
                      setShowUtilityMenu(false);
                    }}
                    className={`w-full flex items-center justify-between gap-2.5 px-3.5 py-2.5 text-left text-sm transition-colors cursor-pointer ${
                      isShortcutsOpen
                        ? 'bg-primary-container text-on-primary-container font-semibold'
                        : 'text-on-surface hover:bg-surface-container-low'
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Keyboard size={15} aria-hidden="true" />
                      <span>Panduan Shortcut</span>
                    </span>
                    <kbd aria-hidden="true" className="px-1.5 py-0.5 text-[10px] font-mono rounded bg-surface-container-high text-on-surface-variant">
                      F8
                    </kbd>
                  </button>
                )}

                <hr aria-hidden="true" className="my-1 border-outline-variant" />

                <button
                  id="btn-refresh-app"
                  type="button"
                  role="menuitem"
                  onClick={() => window.location.reload()}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-left text-sm text-on-surface-variant hover:text-on-surface hover:bg-surface-container-low transition-colors cursor-pointer"
                >
                  <RefreshCw size={15} aria-hidden="true" />
                  <span>Refresh Halaman</span>
                </button>
              </div>
            )}
          </div>

          {/* Direct Control 2: Tutup Shift (Desktop/Tablet >= 640px; mobile uses BottomNav Menu) */}
          {activeSession && onCloseSession && (
            <>
              <div className="hidden sm:block h-5 w-px bg-outline-variant" aria-hidden="true" />
              <button
                id="btn-close-shift"
                type="button"
                onClick={onCloseSession}
                className="hidden sm:flex px-3 py-1.5 bg-surface-container-lowest hover:bg-surface-container-high border border-outline-variant text-on-surface text-xs font-semibold rounded-lg items-center gap-1.5 transition-colors cursor-pointer"
                title="Tutup Shift"
              >
                <LogOut size={14} aria-hidden="true" />
                <span>Tutup Shift</span>
              </button>
            </>
          )}

          <div className="hidden sm:block h-5 w-px bg-outline-variant" aria-hidden="true" />

          {/* Account Menu */}
          <div ref={userContainerRef} id="user-profile-menu" className="relative">
            <button
              ref={userBtnRef}
              id="btn-user-dropdown-toggle"
              type="button"
              aria-label="Menu akun"
              onClick={(e) => {
                e.stopPropagation();
                setShowUtilityMenu(false);
                if (!showUserDropdown && e.detail === 0) {
                  focusFirstMenuRef.current = 'user';
                }
                setShowUserDropdown(prev => !prev);
              }}
              onKeyDown={(e) => handleTriggerKeyDown(e, 'user')}
              className="flex items-center gap-2 bg-surface-dim border border-outline-variant rounded-full pl-1.5 pr-3 py-1 hover:border-signal-teal transition-colors cursor-pointer"
              aria-haspopup="menu"
              aria-expanded={showUserDropdown}
              aria-controls="user-dropdown-menu"
            >
              <div className="w-6 h-6 rounded-full bg-primary text-on-primary flex items-center justify-center font-bold text-[10px]">
                {userRole === 'owner' ? 'OW' : 'CA'}
              </div>
              <span className="font-semibold text-xs text-on-surface capitalize">{userRole || 'Cashier'}</span>
            </button>

            {showUserDropdown && (
              <div
                ref={userMenuRef}
                id="user-dropdown-menu"
                popover="manual"
                role="menu"
                aria-labelledby="btn-user-dropdown-toggle"
                onKeyDown={(e) => handleMenuKeyDown(e, 'user')}
                className="fahinex-popover-menu w-48 z-50"
              >
                <Link
                  href="/mobile"
                  role="menuitem"
                  onClick={() => setShowUserDropdown(false)}
                  className="block px-4 py-2.5 text-sm text-on-surface hover:bg-surface-container-low transition-colors"
                >
                  Operasional mobile
                </Link>
                <button
                  id="btn-logout"
                  type="button"
                  role="menuitem"
                  onClick={handleLogout}
                  className="w-full flex items-center gap-2.5 px-4 py-2.5 text-left hover:bg-error-container hover:text-on-error-container text-on-surface-variant text-sm font-medium transition-colors cursor-pointer"
                >
                  <LogOut size={14} aria-hidden="true" />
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
        onOpenShiftHistory={onOpenShiftHistory}
        onCloseSession={onCloseSession}
        activeSession={activeSession}
        theme={theme}
        onToggleTheme={toggleTheme}
        onLogout={handleLogout}
      />

      {/* Footer Hotkey Status Bar (Desktop/Tablet >= 640px) */}
      <footer id="pos-footer" role="contentinfo" aria-label="Status Pintasan Keyboard" className="hidden sm:flex bg-surface-container border-t border-outline-variant h-10 shrink-0 items-center justify-between px-4 z-50">
        <nav id="footer-shortcut-list" aria-label="Pintasan Tombol Cepat" className="flex items-center gap-5 text-on-surface-variant text-xs font-medium">
          <button id="btn-footer-f1" type="button" onClick={() => onModeChange('warung')} className="hover:text-on-surface transition-colors flex items-center gap-1.5 cursor-pointer">
            <kbd className="bg-surface-container-low border border-outline-variant px-1.5 py-0.5 rounded font-mono font-bold text-on-surface text-[11px]">F1</kbd> Kasir
          </button>
          {userRole === 'owner' ? (
            <button id="btn-footer-f3" type="button" onClick={() => onModeChange('admin')} className="hover:text-on-surface transition-colors flex items-center gap-1.5 cursor-pointer">
              <kbd className="bg-surface-container-low border border-outline-variant px-1.5 py-0.5 rounded font-mono font-bold text-on-surface text-[11px]">F3</kbd> Admin
            </button>
          ) : (
            <button
              id="btn-footer-f3-discount"
              type="button"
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
            type="button"
            onClick={onReprint}
            disabled={!onReprint}
            className="hover:text-on-surface transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-30"
          >
            <kbd className="bg-surface-container-low border border-outline-variant px-1.5 py-0.5 rounded font-mono font-bold text-on-surface text-[11px]">F10</kbd> Cetak Ulang
          </button>
          <button
            id="btn-footer-esc"
            type="button"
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
    </div>
  );
}
