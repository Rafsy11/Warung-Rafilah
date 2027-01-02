import { useDeferredEffect } from '@/lib/useDeferredEffect';
import type { CashSession, OutletSummary } from '@/types/api';
import type { PosMode } from '@/lib/pos/mode';
import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  RefreshCw,
  Printer,
  BarChart3,
  Sun,
  Moon,
  Monitor,
  LogOut,
  MessageSquareText,
  Keyboard,
  Calculator,
  SlidersHorizontal,
  ChevronDown,
  ReceiptText,
  Building2,
  Check,
  Bell,
  AlertTriangle,
  Sparkles,
  CheckCheck,
  X,
  CloudOff,
  Lock,
  Clock,
  Banknote,
} from 'lucide-react';
import {
  APP_RELEASE_DATE,
  APP_RELEASE_VERSION,
  CURRENT_RELEASE_NOTES,
  RELEASE_NOTES_SEEN_KEY,
} from '@/lib/release-notes';
import { useRouter } from 'next/navigation';
import BottomNav from '@/components/layout/BottomNav';
import FahinexLogo from '@/components/brand/FahinexLogo';
import SubscriptionBanner from '@/components/pos/SubscriptionBanner';
import ModalDialog from '@/components/ui/ModalDialog';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import type { TenantSubscriptionSummary } from '@/lib/saas/plans';
import Link from 'next/link';
import { useToast } from '@/components/ui/ToastProvider';
import { useStoreSettings } from '@/components/providers/StoreSettingsProvider';
import { useDeviceEnvironment } from '@/hooks/useDeviceEnvironment';
import { resolveThemePreference, type ThemePreference } from '@/lib/device/environment';
import { clearProductCache } from '@/lib/cache/product-cache';
import { getRoleInitials, getRoleLabel, isManagementRole, isOwnerRole } from '@/lib/roles';
import { isTauriDesktop, offlineGetBootstrap, offlineSyncLogout } from '@/lib/desktop/tauri-bridge';

type AppShellProps = {
  children: React.ReactNode;
  mode: PosMode;
  onModeChange: (mode: PosMode) => void;
  userRole?: string;
  onReprint?: () => void;
  activeSession?: CashSession | null;
  onCloseSession?: () => void;
  onCloseSessionForLogout?: () => void;
  isAiOpen?: boolean;
  onToggleAi?: () => void;
  aiAssistantEnabled?: boolean;
  isShortcutsOpen?: boolean;
  onToggleShortcuts?: () => void;
  isCalculatorOpen?: boolean;
  onToggleCalculator?: () => void;
  onOpenShiftHistory?: () => void;
  onOpenCashDrawerStatus?: () => void;
  onCancel?: () => void;
  onRefreshData?: () => void;
  onOpenStockTrends?: () => void;
  pendingOutboxCount?: number;
  refreshingData?: boolean;
  onOpenOfflinePos?: () => void;
  onLockScreen?: () => void;
  isServerOffline?: boolean;
  outlets?: OutletSummary[];
  activeOutletId?: string;
  switchingOutlet?: boolean;
  onSwitchOutlet?: (outletId: string) => void;
  subscription?: TenantSubscriptionSummary | null;
};

const NOTIFICATIONS_POLL_MS = 60_000;

function getEnabledMenuItems(menuEl: HTMLElement | null): HTMLElement[] {
  if (!menuEl) return [];
  return Array.from(
    menuEl.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]')
  ).filter((item) => {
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
  onCloseSessionForLogout,
  isAiOpen = false,
  onToggleAi,
  aiAssistantEnabled = false,
  isShortcutsOpen = false,
  onToggleShortcuts,
  isCalculatorOpen = false,
  onToggleCalculator,
  onOpenShiftHistory,
  onOpenCashDrawerStatus,
  onCancel,
  onRefreshData,
  onOpenStockTrends,
  pendingOutboxCount = 0,
  refreshingData = false,
  onOpenOfflinePos,
  onLockScreen,
  isServerOffline = false,
  outlets = [],
  activeOutletId,
  switchingOutlet = false,
  onSwitchOutlet,
  subscription: subscriptionProp,
}: AppShellProps) {
  const [time, setTime] = useState<string>('');
  const [theme, setTheme] = useState<'light' | 'dark'>('dark');
  const [themePreference, setThemePreference] = useState<ThemePreference>('dark');
  const [showUtilityMenu, setShowUtilityMenu] = useState(false);
  const [showUserDropdown, setShowUserDropdown] = useState(false);
  const [showShiftLogoutGuard, setShowShiftLogoutGuard] = useState(false);
  const [showReleaseNotes, setShowReleaseNotes] = useState(false);
  const [hasUnseenRelease, setHasUnseenRelease] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const [notifications, setNotifications] = useState<Array<{
    id: string;
    actor_name: string;
    category: string;
    title: string;
    message: string;
    approval_status: 'info' | 'pending' | 'approved' | 'rejected';
    is_read: boolean;
    outlet_name?: string | null;
    metadata?: Record<string, unknown> | null;
    created_at: string;
  }>>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [pendingApprovals, setPendingApprovals] = useState(0);
  const [loadingNotifications, setLoadingNotifications] = useState(false);
  const [busyNotifId, setBusyNotifId] = useState<string | null>(null);
  const [pendingNotifAction, setPendingNotifAction] = useState<{
    id: string;
    title: string;
    action: 'approve' | 'reject';
  } | null>(null);
  const [pendingSwitchOutlet, setPendingSwitchOutlet] = useState<OutletSummary | null>(null);
  const [confirmLogoutOpen, setConfirmLogoutOpen] = useState(false);
  const [fetchedSubscription, setFetchedSubscription] = useState<TenantSubscriptionSummary | null>(null);
  const [userProfile, setUserProfile] = useState<{
    full_name?: string | null;
    username?: string | null;
    email?: string | null;
  } | null>(null);

  const resolvedSubscription =
    subscriptionProp !== undefined ? subscriptionProp : fetchedSubscription;

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;

    void (async () => {
      try {
        const res = await fetch('/api/auth/me', {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as {
          subscription?: TenantSubscriptionSummary | null;
          full_name?: string | null;
          username?: string | null;
          email?: string | null;
        };
        if (cancelled) return;
        if (subscriptionProp === undefined && data.subscription) {
          setFetchedSubscription(data.subscription);
        }
        setUserProfile({
          full_name: data.full_name ?? null,
          username: data.username ?? null,
          email: data.email ?? null,
        });
      } catch {
        // Ignore abort and transient network errors for optional banner/profile
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [subscriptionProp]);

  const router = useRouter();
  const { showToast } = useToast();
  const { settings: storeSettings, loading: storeSettingsLoading } = useStoreSettings();
  const { environment, isPageVisible } = useDeviceEnvironment();
  const isOwner = isOwnerRole(userRole);
  const isManager = isManagementRole(userRole);
  const isKasirOperator = userRole === 'owner' || userRole === 'cashier';

  const wasOnlineRef = useRef<boolean | null>(null);
  const warnedBatteryRef = useRef(false);
  const releaseToastShownRef = useRef(false);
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
      if (wasOnlineRef.current === false && !isServerOffline) {
        showToast('Koneksi jaringan tersambung kembali.', 'success');
      }
      wasOnlineRef.current = true;
    };

    const handleOffline = () => {
      if (wasOnlineRef.current !== false && !isServerOffline) {
        showToast('Koneksi terputus. Mode offline aktif — transaksi Tunai tetap dicatat lokal.', 'warning');
      }
      wasOnlineRef.current = false;
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [showToast, isServerOffline]);

  const fetchOwnerNotifications = useCallback(async () => {
    if (!isManager || (typeof navigator !== 'undefined' && !navigator.onLine)) return;
    setLoadingNotifications(true);
    try {
      const res = await fetch('/api/notifications', { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      setNotifications(Array.isArray(data.items) ? data.items : []);
      setUnreadCount(Number(data.unread_count || 0));
      setPendingApprovals(Number(data.pending_approvals || 0));
    } catch {
      // Non-fatal optional poll
    } finally {
      setLoadingNotifications(false);
    }
  }, [isManager]);

  useEffect(() => {
    if (!isManager) return;
    const poll = () => {
      if (document.visibilityState === 'visible' && (typeof navigator === 'undefined' || navigator.onLine)) {
        void fetchOwnerNotifications();
      }
    };
    const kick = setTimeout(() => {
      if (typeof navigator === 'undefined' || navigator.onLine) {
        void fetchOwnerNotifications();
      }
    }, 0);
    const onFocus = () => poll();
    const onVisibility = () => poll();
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    const intervalId = window.setInterval(poll, NOTIFICATIONS_POLL_MS);
    return () => {
      clearTimeout(kick);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearInterval(intervalId);
    };
  }, [isManager, activeOutletId, fetchOwnerNotifications]);

  const handleNotificationAction = useCallback(
    async (id: string, action: 'mark_read' | 'approve' | 'reject') => {
      setBusyNotifId(id);
      try {
        const res = await fetch(`/api/notifications/${id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          showToast(data?.error?.message || 'Gagal memproses notifikasi.', 'error');
          return;
        }
        if (action === 'approve') {
          showToast('Pengajuan diskon disetujui & langsung aktif di kasir.', 'success');
          onRefreshData?.();
        } else if (action === 'reject') {
          showToast('Pengajuan diskon ditolak.', 'info');
        }
        await fetchOwnerNotifications();
      } catch {
        showToast('Koneksi bermasalah saat memproses notifikasi.', 'error');
      } finally {
        setBusyNotifId(null);
      }
    },
    [fetchOwnerNotifications, onRefreshData, showToast]
  );

  const handleMarkAllRead = useCallback(async () => {
    try {
      const res = await fetch('/api/notifications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'mark_all_read' }),
      });
      if (res.ok) {
        await fetchOwnerNotifications();
      }
    } catch {
      // ignore transient error
    }
  }, [fetchOwnerNotifications]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    let seen: string | null = null;
    try {
      seen = window.localStorage.getItem(RELEASE_NOTES_SEEN_KEY);
    } catch {
      return;
    }
    if (seen === APP_RELEASE_VERSION) return;
    const canAutoNotify = isManagementRole(userRole) || userRole === 'warehouse';
    const timer = setTimeout(() => {
      setHasUnseenRelease(true);
      if (canAutoNotify && !releaseToastShownRef.current) {
        releaseToastShownRef.current = true;
        showToast(
          `Pembaruan Fahinex v${APP_RELEASE_VERSION}: lihat ringkasan perubahan di menu "Apa yang Baru".`,
          'info'
        );
      }
    }, 900);
    return () => clearTimeout(timer);
  }, [showToast, userRole]);

  const markReleaseNotesSeen = useCallback(() => {
    setHasUnseenRelease(false);
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(RELEASE_NOTES_SEEN_KEY, APP_RELEASE_VERSION);
    } catch {
      // Ignore storage quota / privacy mode restrictions
    }
  }, []);

  const handleLogout = useCallback(async (bypassShiftGuard = false) => {
    setShowUserDropdown(false);

    // Optimasi #1: Cashier must close active shift before logging out
    if (!bypassShiftGuard && userRole === 'cashier' && activeSession) {
      setShowShiftLogoutGuard(true);
      return;
    }

    if (typeof window !== 'undefined' && isTauriDesktop()) {
      try {
        const bootstrap = await offlineGetBootstrap();
        const pendingTotal = Math.max(0, Number(bootstrap?.total_pending_outbox_all_scopes ?? 0));
        if (pendingTotal > 0) {
          showToast(
            `Sinkronkan ${pendingTotal} transaksi offline tertunda sebelum logout.`,
            'error'
          );
          return;
        }
      } catch (err) {
        console.warn('Gagal memeriksa antrean offline sebelum logout:', err);
      }
    }

    clearProductCache();

    if (typeof window !== 'undefined') {
      try {
        const keysToRemove: string[] = [];
        for (let i = 0; i < window.localStorage.length; i += 1) {
          const key = window.localStorage.key(i);
          if (key && key.startsWith('fahinex_offline_held_carts:')) {
            keysToRemove.push(key);
          }
        }
        for (const key of keysToRemove) {
          window.localStorage.removeItem(key);
        }
      } catch {
        // Ignore storage restrictions
      }
    }

    let webLogoutOk = false;
    try {
      const res = await fetch('/api/auth/logout', { method: 'POST' });
      if (res.status === 409) {
        const errBody = await res.json().catch(() => ({}));
        if (errBody?.error?.code === 'open_shift_must_close') {
          setShowShiftLogoutGuard(true);
          return;
        }
      }
      webLogoutOk = res.ok;
    } catch (err) {
      console.error('Gagal logout:', err);
    }

    if (typeof window !== 'undefined' && isTauriDesktop()) {
      try {
        await offlineSyncLogout(window.location.origin);
      } catch (err) {
        console.warn('Gagal membersihkan sesi desktop:', err);
      }
    }

    if (webLogoutOk || (typeof window !== 'undefined' && isTauriDesktop())) {
      if (typeof window !== 'undefined') {
        try {
          const lockKeysToRemove: string[] = [];
          for (let i = 0; i < window.sessionStorage.length; i += 1) {
            const key = window.sessionStorage.key(i);
            if (key && key.startsWith('fahinex_screen_locked:')) {
              lockKeysToRemove.push(key);
            }
          }
          for (const key of lockKeysToRemove) {
            window.sessionStorage.removeItem(key);
          }
        } catch {
          // Ignore storage restrictions
        }
      }
      router.push('/login');
      router.refresh();
    }
  }, [router, showToast, userRole, activeSession]);

  useEffect(() => {
    const onRequestLogout = (event: Event) => {
      const detail = (event as CustomEvent<{ bypassShiftGuard?: boolean } | undefined>).detail;
      void handleLogout(Boolean(detail?.bypassShiftGuard));
    };
    window.addEventListener('fahinex-request-logout', onRequestLogout);
    return () => window.removeEventListener('fahinex-request-logout', onRequestLogout);
  }, [handleLogout]);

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
    if (!activeSession) {
      warnedBatteryRef.current = false;
      return;
    }
    if (environment.batteryCritical && !warnedBatteryRef.current) {
      warnedBatteryRef.current = true;
      const pct = environment.batteryLevel !== null ? Math.round(environment.batteryLevel * 100) : 15;
      showToast(`Baterai perangkat rendah (${pct}%). Sambungkan pengisi daya agar shift kasir tidak terputus.`, 'warning');
    } else if (!environment.batteryCritical) {
      warnedBatteryRef.current = false;
    }
  }, [activeSession, environment.batteryCritical, environment.batteryLevel, showToast]);

  const applyThemePreference = useCallback((pref: ThemePreference, persist = true) => {
    const systemPrefersDark =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches;
    const state = resolveThemePreference(pref, systemPrefersDark);
    setThemePreference(state.preference);
    setTheme(state.resolved);
    if (persist) {
      try {
        localStorage.setItem('theme', state.preference);
      } catch {
        // ignore storage restrictions
      }
    }
    document.documentElement.classList.toggle('dark', state.resolved === 'dark');
    document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', state.colorSchemeMeta);
  }, []);

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const syncFromStorage = () => {
      let saved: string | null = null;
      try {
        saved = localStorage.getItem('theme');
      } catch {
        saved = null;
      }
      const state = resolveThemePreference(saved, media.matches);
      setThemePreference(state.preference);
      setTheme(state.resolved);
      document.documentElement.classList.toggle('dark', state.resolved === 'dark');
      document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', state.colorSchemeMeta);
    };

    const timer = setTimeout(syncFromStorage, 0);
    const handleStorage = (e: StorageEvent) => {
      if (e.key === 'theme') syncFromStorage();
    };
    const handleSystemThemeChange = () => {
      try {
        if (localStorage.getItem('theme') === 'system') syncFromStorage();
      } catch {
        // ignore storage restrictions
      }
    };
    window.addEventListener('storage', handleStorage);
    media.addEventListener('change', handleSystemThemeChange);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('storage', handleStorage);
      media.removeEventListener('change', handleSystemThemeChange);
    };
  }, []);

  const toggleTheme = useCallback(() => {
    const nextTheme: ThemePreference = theme === 'dark' ? 'light' : 'dark';
    applyThemePreference(nextTheme, true);
  }, [theme, applyThemePreference]);

  useEffect(() => {
    if (!isPageVisible) return;

    const timeZone = environment.timeZone;
    const updateTime = () => {
      const now = new Date();
      try {
        const timeString = now.toLocaleTimeString('en-US', { hour12: false, timeZone });
        const dateString = now.toLocaleDateString('id-ID', {
          day: 'numeric',
          month: 'short',
          year: 'numeric',
          timeZone,
        });
        setTime(`${timeString} | ${dateString}`);
      } catch {
        const timeString = now.toLocaleTimeString('en-US', { hour12: false });
        const dateString = now.toLocaleDateString('id-ID', {
          day: 'numeric',
          month: 'short',
          year: 'numeric',
        });
        setTime(`${timeString} | ${dateString}`);
      }
    };

    const kick = setTimeout(updateTime, 0);
    const interval = setInterval(updateTime, 1000);
    return () => {
      clearTimeout(kick);
      clearInterval(interval);
    };
  }, [isPageVisible, environment.timeZone]);

  return (
    <div id="pos-main-layout" role="application" className="bg-background text-on-background h-[100dvh] w-[100dvw] overflow-hidden flex flex-col select-none">

      {/* Top Navigation Header */}
      <header id="pos-header" role="banner" className="print-hidden bg-surface-container flex justify-between items-center gap-2 w-full px-3 sm:px-4 lg:px-5 border-b border-outline-variant shrink-0 z-50 transition-colors duration-150 overflow-x-clip">
        <div className="flex items-center gap-2 sm:gap-3 lg:gap-4 min-w-0 flex-1">
          {/* Fahinex Brand Lockup + Merchant Context */}
          <div id="brand-identity" className="flex items-center gap-2 sm:gap-3 min-w-0">
            <span className="pos-desktop-only inline-flex">
              <FahinexLogo variant="horizontal" tone="auto" size="sm" />
            </span>
            <span className="pos-compact-only inline-flex">
              <FahinexLogo variant="mark" tone="auto" size="sm" />
            </span>

            <div className="h-5 w-px bg-outline-variant shrink-0" aria-hidden="true" />

            {(() => {
              const primaryTitle = storeSettings.tenant_name || storeSettings.store_name;
              const showBranchSubtitle = Boolean(
                !storeSettingsLoading &&
                  storeSettings.tenant_name &&
                  storeSettings.store_name &&
                  storeSettings.tenant_name !== storeSettings.store_name
              );
              return (
                <div className="flex flex-col min-w-0 leading-tight">
                  <h1
                    id="brand-title"
                    title={
                      storeSettingsLoading
                        ? undefined
                        : showBranchSubtitle
                          ? `${primaryTitle} — ${storeSettings.store_name}`
                          : primaryTitle
                    }
                    className="font-heading text-xs sm:text-[0.8125rem] font-semibold tracking-[-0.01em] text-on-surface leading-snug truncate max-w-[11rem] sm:max-w-[14rem] lg:max-w-[180px]"
                  >
                    {storeSettingsLoading ? (
                      <span
                        className="inline-block h-3.5 w-24 rounded bg-surface-container-high animate-pulse align-middle"
                        aria-label="Memuat nama toko"
                      />
                    ) : (
                      primaryTitle
                    )}
                  </h1>
                  {showBranchSubtitle && (
                    <span
                      title={storeSettings.store_name}
                      className="text-[0.625rem] font-medium text-on-surface-variant truncate max-w-[11rem] sm:max-w-[14rem] lg:max-w-[180px]"
                    >
                      {storeSettings.store_name}
                    </span>
                  )}
                </div>
              );
            })()}
          </div>

          {/* Monochrome Mode Switcher Tabs (Desktop/Tablet Split Shell) */}
          {userRole === 'warehouse' ? (
            <span className="pos-desktop-only inline-flex items-center px-2.5 py-1 rounded-lg bg-surface-container-low border border-outline-variant text-xs font-semibold text-on-surface shrink-0">
              Gudang · Stok &amp; Masuk
            </span>
          ) : userRole === 'admin' ? (
            <span className="pos-desktop-only inline-flex items-center px-2.5 py-1 rounded-lg bg-surface-container-low border border-outline-variant text-xs font-semibold text-on-surface shrink-0">
              Admin Toko · Manajemen Cabang
            </span>
          ) : (
            <nav id="pos-mode-navigation" aria-label="Mode Aplikasi Kasir" className="pos-desktop-only flex bg-surface-container-low border border-outline-variant rounded-lg p-0.5 gap-0.5 shrink-0">
              {isKasirOperator && (
                <button
                  id="btn-mode-warung"
                  type="button"
                  aria-current={mode === 'warung' ? 'page' : undefined}
                  aria-pressed={mode === 'warung'}
                  onClick={() => onModeChange('warung')}
                  className={`px-3 py-1 rounded-md flex items-center gap-1.5 text-xs font-medium transition-colors cursor-pointer ${
                    mode === 'warung'
                      ? 'bg-surface-container-highest text-on-surface font-semibold'
                      : 'text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  {isOwner && (
                    <kbd className="px-1.5 py-0.5 text-[0.6875rem] font-mono rounded bg-surface-dim text-on-surface-variant border border-outline-variant/60">
                      F1
                    </kbd>
                  )}
                  Kasir
                </button>
              )}
              {isManager && (
                <button
                  id="btn-mode-admin"
                  type="button"
                  aria-current={mode === 'admin' ? 'page' : undefined}
                  aria-pressed={mode === 'admin'}
                  onClick={() => onModeChange('admin')}
                  className={`px-3 py-1 rounded-md flex items-center gap-1.5 text-xs font-medium transition-colors cursor-pointer ${
                    mode === 'admin'
                      ? 'bg-surface-container-highest text-on-surface font-semibold'
                      : 'text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  <kbd className="px-1.5 py-0.5 text-[0.6875rem] font-mono rounded bg-surface-dim text-on-surface-variant border border-outline-variant/60">
                    F2
                  </kbd>
                  Admin
                </button>
              )}
            </nav>
          )}
        </div>

        {/* Right Section Tools */}
        <div
          id="header-tools-actions"
          data-header-menu-open={showUtilityMenu || showUserDropdown ? 'true' : undefined}
          className="flex items-center gap-1 sm:gap-1.5 lg:gap-2 shrink-0"
        >
          <time id="pos-header-clock" className="hidden xl:block font-mono text-on-surface-variant text-xs font-medium tabular-nums pr-2">
            {time}
          </time>

          {/* Direct Control: Management Notification Bell (Warehouse restocks, new unpriced SKUs, discount proposals) */}
          {isManager && (
            <button
              id="btn-owner-notifications"
              type="button"
              onClick={() => {
                setShowUtilityMenu(false);
                setShowUserDropdown(false);
                setShowNotifications(true);
                void fetchOwnerNotifications();
              }}
              aria-label={`Notifikasi (${unreadCount} belum dibaca)`}
              title="Notifikasi & persetujuan perubahan gudang"
              className="relative flex items-center justify-center p-2 rounded-lg text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high border border-transparent hover:border-outline-variant transition-colors cursor-pointer"
            >
              <Bell size={15} aria-hidden="true" />
              {(unreadCount > 0 || pendingApprovals > 0) && (
                <span className={`absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full text-[0.625rem] font-bold flex items-center justify-center tabular-nums ${
                  pendingApprovals > 0
                    ? 'bg-warning text-on-primary'
                    : 'bg-primary text-on-primary'
                }`}>
                  {Math.min(99, unreadCount || pendingApprovals)}
                </span>
              )}
            </button>
          )}

          {/* Direct Control 1: Velo Assistant (Owner-only, requires LLM capability flag) */}
          {isOwner && aiAssistantEnabled && onToggleAi && (
            <button
              id="btn-toggle-ai"
              type="button"
              onClick={onToggleAi}
              aria-pressed={isAiOpen}
              className={`pos-desktop-only flex px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer items-center justify-center gap-1.5 border ${
                isAiOpen
                  ? 'bg-surface-container-highest text-on-surface border-outline font-semibold'
                  : 'bg-transparent text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high border-transparent'
              }`}
              title="Velo — Asisten Operasional [F6]"
              aria-label="Buka Asisten Operasional Velo"
            >
              <MessageSquareText size={15} aria-hidden="true" />
              <span className="hidden xl:inline">Velo</span>
            </button>
          )}

          {/* Direct Control: Manual Cashier Lock Screen Button */}
          {mode === 'warung' && isKasirOperator && onLockScreen && (
            <button
              id="btn-lock-cashier-screen"
              type="button"
              onClick={onLockScreen}
              title="Kunci layar kasir (PIN diperlukan untuk membuka kembali)"
              aria-label="Kunci layar kasir"
              className="flex items-center justify-center gap-1 p-2 rounded-lg text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high border border-transparent hover:border-outline-variant transition-colors cursor-pointer"
            >
              <Lock size={15} aria-hidden="true" />
            </button>
          )}

          {/* Direct Control: Direct Online Sync across Kasir, Admin & Gudang (`QA2-09`) */}
          {onRefreshData && (
            <button
              id={mode === 'admin' ? 'btn-admin-refresh-data' : mode === 'warehouse' ? 'btn-warehouse-refresh-data' : 'btn-kasir-refresh-data'}
              type="button"
              onClick={onRefreshData}
              disabled={refreshingData}
              title="Sinkronkan Data & Antrean"
              aria-label={`Sinkronkan Data & Antrean${pendingOutboxCount > 0 ? ` (${pendingOutboxCount} tertunda)` : ''}`}
              className="relative flex items-center justify-center p-2 rounded-lg text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high border border-transparent hover:border-outline-variant transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw
                size={15}
                className={refreshingData ? 'animate-spin' : ''}
                aria-hidden="true"
              />
              {pendingOutboxCount > 0 && (
                <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-warning text-on-primary text-[0.625rem] font-bold flex items-center justify-center tabular-nums">
                  {Math.min(99, pendingOutboxCount)}
                </span>
              )}
            </button>
          )}

          {/* Consolidated Utility Menu (Alat) */}
          <div ref={utilityContainerRef} id="utility-menu-container" className="pos-desktop-only flex relative">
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
              className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer flex items-center gap-1.5 border ${
                showUtilityMenu
                  ? 'bg-surface-container-highest text-on-surface border-outline font-semibold'
                  : 'bg-transparent text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high border-transparent'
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
                      <Sun size={15} className="text-on-surface-variant" aria-hidden="true" />
                    ) : (
                      <Moon size={15} className="text-on-surface-variant" aria-hidden="true" />
                    )}
                    <span>{theme === 'dark' ? 'Mode Terang' : 'Mode Gelap'}</span>
                  </span>
                </button>

                <button
                  id="btn-theme-system"
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={themePreference === 'system'}
                  onClick={() => {
                    applyThemePreference('system', true);
                    closeMenus('utility');
                  }}
                  className={`w-full flex items-center justify-between gap-2.5 px-3.5 py-2.5 text-left text-sm transition-colors cursor-pointer ${
                    themePreference === 'system'
                      ? 'bg-surface-container-high text-on-surface font-semibold'
                      : 'text-on-surface hover:bg-surface-container-low'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Monitor size={15} className="text-on-surface-variant" aria-hidden="true" />
                    <span>Ikuti Tema Sistem</span>
                  </span>
                  {themePreference === 'system' && (
                    <span className="text-[0.6875rem] font-mono text-accent-text">Aktif</span>
                  )}
                </button>

                {isKasirOperator && (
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
                      <Printer size={15} className="text-on-surface-variant" aria-hidden="true" />
                      <span>Cetak Struk</span>
                    </span>
                    <kbd aria-hidden="true" className="px-1.5 py-0.5 text-[0.6875rem] font-mono rounded bg-surface-container-high text-on-surface-variant">
                      F10
                    </kbd>
                  </button>
                )}

                {isKasirOperator && activeSession && onOpenCashDrawerStatus && (
                  <button
                    id="btn-open-cash-drawer-status"
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onOpenCashDrawerStatus();
                      closeMenus();
                    }}
                    className="w-full flex items-center justify-between gap-2.5 px-3.5 py-2.5 text-left text-sm text-on-surface hover:bg-surface-container-low transition-colors cursor-pointer"
                  >
                    <span className="flex items-center gap-2.5">
                      <Banknote size={15} className="text-on-surface-variant" aria-hidden="true" />
                      <span>Kas Laci (Masuk / Keluar)</span>
                    </span>
                    <kbd aria-hidden="true" className="px-1.5 py-0.5 text-[0.6875rem] font-mono rounded bg-surface-container-high text-on-surface-variant">
                      F4
                    </kbd>
                  </button>
                )}

                {userRole !== 'warehouse' && onOpenShiftHistory && (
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
                      <ReceiptText size={15} className="text-on-surface-variant" aria-hidden="true" />
                      <span>Riwayat Transaksi</span>
                    </span>
                  </button>
                )}

                {isOwner && (
                  <Link
                    id="btn-daily-reports"
                    href="/pos/reports"
                    role="menuitem"
                    onClick={() => setShowUtilityMenu(false)}
                    className="w-full flex items-center justify-between gap-2.5 px-3.5 py-2.5 text-left text-sm text-on-surface hover:bg-surface-container-low transition-colors cursor-pointer"
                  >
                    <span className="flex items-center gap-2.5">
                      <BarChart3 size={15} className="text-on-surface-variant" aria-hidden="true" />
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
                        ? 'bg-surface-container-high text-on-surface font-semibold'
                        : 'text-on-surface hover:bg-surface-container-low'
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Calculator size={15} className="text-on-surface-variant" aria-hidden="true" />
                      <span>Kalkulator</span>
                    </span>
                    <kbd aria-hidden="true" className="px-1.5 py-0.5 text-[0.6875rem] font-mono rounded bg-surface-container-high text-on-surface-variant">
                      Alt+C
                    </kbd>
                  </button>
                )}

                {onRefreshData && (
                  <button
                    id="btn-sync-online-data"
                    type="button"
                    role="menuitem"
                    disabled={refreshingData}
                    onClick={() => {
                      closeMenus();
                      onRefreshData();
                    }}
                    className="w-full flex items-center justify-between gap-2.5 px-3.5 py-2.5 text-left text-sm text-on-surface hover:bg-surface-container-low transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <span className="flex items-center gap-2.5">
                      <RefreshCw size={15} className={refreshingData ? 'animate-spin text-signal-teal' : 'text-on-surface-variant'} aria-hidden="true" />
                      <span>Sinkronkan Data &amp; Antrean</span>
                    </span>
                    {pendingOutboxCount > 0 && (
                      <span className="px-1.5 py-0.5 rounded-full bg-warning-container text-on-warning-container text-[0.625rem] font-bold tabular-nums">
                        {pendingOutboxCount}
                      </span>
                    )}
                  </button>
                )}

                {onOpenOfflinePos && (
                  <button
                    id="btn-open-offline-pos"
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      closeMenus();
                      onOpenOfflinePos();
                    }}
                    className="w-full flex items-center justify-between gap-2.5 px-3.5 py-2.5 text-left text-sm text-on-surface hover:bg-surface-container-low transition-colors cursor-pointer"
                  >
                    <span className="flex items-center gap-2.5">
                      <CloudOff size={15} className="text-on-surface-variant" aria-hidden="true" />
                      <span>Mode Offline</span>
                    </span>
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
                        ? 'bg-surface-container-high text-on-surface font-semibold'
                        : 'text-on-surface hover:bg-surface-container-low'
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Keyboard size={15} className="text-on-surface-variant" aria-hidden="true" />
                      <span>Pintasan Keyboard</span>
                    </span>
                    <kbd aria-hidden="true" className="px-1.5 py-0.5 text-[0.6875rem] font-mono rounded bg-surface-container-high text-on-surface-variant">
                      F8
                    </kbd>
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Direct Control 2: Tutup Shift (Desktop/Tablet Split Shell; compact uses BottomNav Menu) */}
          {isKasirOperator && activeSession && onCloseSession && (
            <button
              id="btn-close-shift"
              type="button"
              onClick={onCloseSession}
              className="pos-desktop-only flex px-2.5 py-1.5 bg-transparent hover:bg-surface-container-high border border-outline-variant text-on-surface text-xs font-medium rounded-lg items-center gap-1.5 transition-colors cursor-pointer"
              title="Tutup Shift"
            >
              <LogOut size={14} className="text-on-surface-variant" aria-hidden="true" />
              <span className="hidden lg:inline">Tutup Shift</span>
            </button>
          )}

          <div className="pos-desktop-only block h-5 w-px bg-outline-variant mx-0.5" aria-hidden="true" />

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
              className="flex items-center gap-2 bg-surface-container-low border border-outline-variant rounded-full pl-1.5 pr-3 py-1 hover:bg-surface-container-high transition-colors cursor-pointer"
              aria-haspopup="menu"
              aria-expanded={showUserDropdown}
              aria-controls="user-dropdown-menu"
            >
              <div className="w-6 h-6 rounded-full bg-surface-container-highest text-on-surface flex items-center justify-center font-semibold text-[0.6875rem]">
                {getRoleInitials(userRole)}
              </div>
              <span className="font-medium text-xs text-on-surface">
                {getRoleLabel(userRole, true)}
              </span>
            </button>

            {showUserDropdown && (
              <div
                ref={userMenuRef}
                id="user-dropdown-menu"
                popover="manual"
                role="menu"
                aria-labelledby="btn-user-dropdown-toggle"
                onKeyDown={(e) => handleMenuKeyDown(e, 'user')}
                className="fahinex-popover-menu w-60 z-50"
              >
                <div className="px-3.5 py-2.5 border-b border-outline-variant min-w-0">
                  <div
                    className="text-xs font-semibold text-on-surface truncate"
                    title={userProfile?.full_name || getRoleLabel(userRole)}
                  >
                    {userProfile?.full_name || getRoleLabel(userRole)}
                  </div>
                  {userProfile?.username && (
                    <div
                      className="text-[0.6875rem] font-mono text-on-surface-variant truncate mt-0.5"
                      title={`@${userProfile.username}`}
                    >
                      @{userProfile.username}
                    </div>
                  )}
                  {userProfile?.email && (
                    <div
                      className="text-[0.6875rem] text-on-surface-variant truncate"
                      title={userProfile.email}
                    >
                      {userProfile.email}
                    </div>
                  )}
                  {resolvedSubscription?.plan_label && (
                    <div
                      className="mt-1.5 inline-flex max-w-full items-center px-1.5 py-0.5 rounded border border-outline-variant bg-surface-container-high text-[0.6875rem] font-medium text-on-surface"
                      title={`Paket ${resolvedSubscription.plan_label}`}
                    >
                      <span className="truncate">Paket {resolvedSubscription.plan_label}</span>
                    </div>
                  )}
                </div>
                {isOwner && outlets.length > 1 && onSwitchOutlet && (
                  <>
                    <div className="px-3.5 pt-2 pb-1 text-[0.6875rem] font-semibold text-on-surface-variant flex items-center gap-1.5">
                      <Building2 size={12} aria-hidden="true" />
                      <span>Cabang aktif</span>
                    </div>
                    {outlets.map(outlet => {
                      const isCurrent = outlet.id === activeOutletId;
                      return (
                        <button
                          key={outlet.id}
                          type="button"
                          role="menuitemradio"
                          aria-checked={isCurrent}
                          disabled={switchingOutlet || isCurrent}
                          onClick={() => {
                            closeMenus();
                            if (!isCurrent) setPendingSwitchOutlet(outlet);
                          }}
                          className={`w-full flex items-center justify-between gap-2 px-3.5 py-2 text-left text-xs transition-colors cursor-pointer disabled:cursor-default ${
                            isCurrent
                              ? 'bg-surface-container-high text-on-surface font-semibold'
                              : 'text-on-surface hover:bg-surface-container-low font-medium'
                          }`}
                        >
                          <span className="min-w-0 truncate" title={outlet.name}>{outlet.name}</span>
                          {isCurrent && <Check size={14} className="text-signal-teal shrink-0" aria-hidden="true" />}
                        </button>
                      );
                    })}
                    <hr aria-hidden="true" className="my-1 border-outline-variant" />
                  </>
                )}
                <button
                  id="btn-release-notes"
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    closeMenus();
                    setShowReleaseNotes(true);
                  }}
                  className="w-full flex items-center justify-between gap-2.5 px-3.5 py-2.5 text-left text-sm text-on-surface hover:bg-surface-container-low transition-colors cursor-pointer"
                >
                  <span className="flex items-center gap-2.5">
                    <Sparkles size={15} className="text-signal-teal" aria-hidden="true" />
                    <span>Apa yang Baru</span>
                  </span>
                  {hasUnseenRelease ? (
                    <span className="px-1.5 py-0.5 rounded bg-primary text-on-primary text-[0.625rem] font-bold">
                      BARU
                    </span>
                  ) : (
                    <span className="font-mono text-[0.6875rem] text-on-surface-variant">
                      v{APP_RELEASE_VERSION}
                    </span>
                  )}
                </button>

                <button
                  id="btn-logout"
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    closeMenus();
                    if (userRole === 'cashier' && activeSession) {
                      setShowShiftLogoutGuard(true);
                      return;
                    }
                    setConfirmLogoutOpen(true);
                  }}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-left hover:bg-error-container hover:text-on-error-container text-on-surface-variant text-sm font-medium transition-colors cursor-pointer"
                >
                  <LogOut size={14} className="shrink-0" aria-hidden="true" />
                  <span>Keluar</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      <SubscriptionBanner
        subscription={resolvedSubscription}
        isOwner={isOwnerRole(userRole)}
      />

      {/* Main Content Workspace */}
      <main id="pos-main-content" role="main" className="flex-1 min-h-0 flex overflow-hidden p-2 md:p-3.5 gap-2 md:gap-3.5">
        {children}
      </main>

      {/* Compact Bottom Navigation (Phones Portrait & Touch Phone Landscape) */}
      <BottomNav
        mode={mode}
        onModeChange={onModeChange}
        userRole={userRole}
        onReprint={onReprint}
        onToggleAi={onToggleAi}
        aiAssistantEnabled={aiAssistantEnabled}
        onToggleShortcuts={onToggleShortcuts}
        onToggleCalculator={onToggleCalculator}
        onOpenShiftHistory={userRole !== 'warehouse' ? onOpenShiftHistory : undefined}
        onOpenCashDrawerStatus={isKasirOperator && activeSession ? onOpenCashDrawerStatus : undefined}
        onCloseSession={isKasirOperator ? onCloseSession : undefined}
        onRefreshData={onRefreshData}
        activeSession={isKasirOperator ? activeSession : null}
        theme={theme}
        onToggleTheme={toggleTheme}
        onLogout={handleLogout}
        outlets={outlets}
        activeOutletId={activeOutletId}
        switchingOutlet={switchingOutlet}
        onSwitchOutlet={onSwitchOutlet}
      />

      {/* Footer Hotkey Status Bar (Desktop/Tablet Split Shell) */}
      <footer id="pos-footer" role="contentinfo" aria-label="Status Pintasan Keyboard" className="print-hidden pos-desktop-only flex bg-surface-container border-t border-outline-variant shrink-0 items-center justify-between px-4 z-50">
        <nav id="footer-shortcut-list" aria-label="Pintasan Tombol Cepat" className="flex items-center gap-5 text-on-surface-variant text-xs font-medium">
          <button
            id="btn-footer-f7"
            type="button"
            onClick={() => {
              const targetId =
                mode === 'warehouse'
                  ? 'warehouse-search-input'
                  : mode === 'admin'
                  ? 'admin-product-search-input'
                  : 'input-barcode-scan';
              const target = document.getElementById(targetId) as HTMLInputElement | null;
              target?.focus();
              target?.select();
            }}
            className="hover:text-on-surface transition-colors flex items-center gap-1.5 cursor-pointer"
          >
            <kbd className="bg-surface-container-low border border-outline-variant px-1.5 py-0.5 rounded font-mono font-semibold text-on-surface text-[0.6875rem]">F7</kbd> Cari
          </button>
          {mode === 'warung' && (
            <button
              id="btn-footer-altn"
              type="button"
              onClick={() => window.dispatchEvent(new CustomEvent('hotkey-add-non-barcode'))}
              className="hover:text-on-surface transition-colors flex items-center gap-1.5 cursor-pointer"
            >
              <kbd className="bg-surface-container-low border border-outline-variant px-1.5 py-0.5 rounded font-mono font-semibold text-on-surface text-[0.6875rem]">Alt+N</kbd> Item Manual
            </button>
          )}
          {isKasirOperator && activeSession && onOpenCashDrawerStatus && (
            <button
              id="btn-footer-f4"
              type="button"
              onClick={onOpenCashDrawerStatus}
              className="hover:text-on-surface transition-colors flex items-center gap-1.5 cursor-pointer"
            >
              <kbd className="bg-surface-container-low border border-outline-variant px-1.5 py-0.5 rounded font-mono font-semibold text-on-surface text-[0.6875rem]">F4</kbd> Kas Laci
            </button>
          )}
          {isKasirOperator && (
            <>
              <button
                id="btn-footer-f10"
                type="button"
                onClick={onReprint}
                disabled={!onReprint}
                className="hover:text-on-surface transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-30"
              >
                <kbd className="bg-surface-container-low border border-outline-variant px-1.5 py-0.5 rounded font-mono font-semibold text-on-surface text-[0.6875rem]">F10</kbd> Cetak Ulang
              </button>
              <button
                id="btn-footer-esc"
                type="button"
                onClick={onCancel}
                disabled={!onCancel}
                className="hover:text-on-surface transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-30"
              >
                <kbd className="bg-surface-container-low border border-outline-variant px-1.5 py-0.5 rounded font-mono font-semibold text-on-surface text-[0.6875rem]">ESC</kbd> Batal
              </button>
            </>
          )}
        </nav>
        <button
          id="app-version-indicator"
          type="button"
          onClick={() => setShowReleaseNotes(true)}
          className="inline-flex items-center gap-1.5 font-mono text-[0.6875rem] text-on-surface-variant hover:text-on-surface transition-colors cursor-pointer"
          title="Lihat catatan pembaruan"
        >
          {hasUnseenRelease && (
            <span className="w-1.5 h-1.5 rounded-full bg-signal-teal" aria-hidden="true" />
          )}
          <span>Fahinex POS · v{APP_RELEASE_VERSION}</span>
        </button>
      </footer>

      {/* Release Notes / What's New Modal (non-blocking, triggered on demand) */}
      <ModalDialog
        id="release-notes-dialog"
        open={showReleaseNotes}
        onClose={() => {
          setShowReleaseNotes(false);
          markReleaseNotesSeen();
        }}
        title={`Pembaruan Fahinex POS v${APP_RELEASE_VERSION}`}
        subtitle={`Dirilis ${APP_RELEASE_DATE}`}
        icon={<Sparkles size={18} className="text-signal-teal" aria-hidden="true" />}
        maxWidth="32rem"
        footer={
          <button
            id="btn-close-release-notes"
            type="button"
            onClick={() => {
              setShowReleaseNotes(false);
              markReleaseNotesSeen();
            }}
            className="px-4 py-2 rounded-lg bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold cursor-pointer"
          >
            Mengerti
          </button>
        }
      >
        <ul className="flex flex-col gap-2.5 max-h-[55dvh] overflow-y-auto pr-0.5">
          {CURRENT_RELEASE_NOTES.map((item) => (
            <li
              key={item.title}
              className="rounded-xl border border-outline-variant bg-surface-container-low p-3 flex flex-col gap-1"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`px-1.5 py-0.5 rounded text-[0.625rem] font-semibold border ${
                    item.tag === 'Perbaikan'
                      ? 'bg-warning-container text-on-warning-container border-warning/30'
                      : item.tag === 'Keamanan'
                        ? 'bg-success-container text-on-success-container border-success/30'
                        : 'bg-primary-container text-on-primary-container border-primary/25'
                  }`}
                >
                  {item.tag}
                </span>
                <span className="text-xs font-semibold text-on-surface">{item.title}</span>
              </div>
              <p className="text-xs text-on-surface-variant leading-relaxed">
                {item.description}
              </p>
            </li>
          ))}
        </ul>
      </ModalDialog>

      {/* Optimasi #1: Cashier Open-Shift Logout Guard Modal */}
      <ModalDialog
        id="cashier-logout-shift-guard"
        open={showShiftLogoutGuard}
        onClose={() => setShowShiftLogoutGuard(false)}
        title="Shift Kasir Masih Terbuka"
        subtitle="Tutup shift terlebih dahulu sebelum keluar dari akun kasir."
        icon={<AlertTriangle size={18} className="text-warning" aria-hidden="true" />}
        maxWidth="26rem"
        footer={
          <>
            <button
              type="button"
              onClick={() => setShowShiftLogoutGuard(false)}
              className="px-4 py-2 rounded-lg bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-on-surface text-xs font-semibold cursor-pointer"
            >
              Batal
            </button>
            <button
              id="btn-logout-close-shift-now"
              type="button"
              onClick={() => {
                setShowShiftLogoutGuard(false);
                (onCloseSessionForLogout ?? onCloseSession)?.();
              }}
              className="px-4 py-2 rounded-lg bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold cursor-pointer"
            >
              Tutup Shift Sekarang
            </button>
          </>
        }
      >
        <p className="text-xs text-on-surface-variant leading-relaxed">
          Untuk menjaga akurasi kas laci dan laporan serah terima shift, akun kasir wajib menyelesaikan prosedur <strong>Tutup Shift</strong> terlebih dahulu sebelum keluar.
        </p>
      </ModalDialog>

      {/* Optimasi #5: Management Notification & Approval Center */}
      {isManager && (
        <ModalDialog
          id="owner-notifications-dialog"
          open={showNotifications}
          onClose={() => setShowNotifications(false)}
          title="Notifikasi & Aktivitas Toko"
          subtitle={
            pendingApprovals > 0
              ? `${pendingApprovals} pengajuan diskon menunggu persetujuan`
              : `${unreadCount} notifikasi belum dibaca`
          }
          icon={<Bell size={18} className="text-signal-teal" aria-hidden="true" />}
          maxWidth="36rem"
          footer={
            <div className="w-full flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                disabled={unreadCount <= 0}
                onClick={() => void handleMarkAllRead()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high disabled:opacity-40 cursor-pointer"
              >
                <CheckCheck size={14} aria-hidden="true" />
                <span>Tandai semua dibaca</span>
              </button>
              <button
                type="button"
                onClick={() => setShowNotifications(false)}
                className="px-4 py-2 rounded-lg bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-on-surface text-xs font-semibold cursor-pointer"
              >
                Tutup
              </button>
            </div>
          }
        >
          {loadingNotifications && notifications.length === 0 ? (
            <div className="py-8 text-center text-xs text-on-surface-variant">Memuat notifikasi...</div>
          ) : notifications.length === 0 ? (
            <div className="py-8 text-center text-xs text-on-surface-variant">
              Belum ada aktivitas gudang atau pengajuan diskon baru.
            </div>
          ) : (
            <div className="flex flex-col gap-2.5 max-h-[55dvh] overflow-y-auto pr-0.5">
              {notifications.map(n => {
                const isPending = n.approval_status === 'pending';
                const isBusy = busyNotifId === n.id;
                return (
                  <article
                    key={n.id}
                    className={`rounded-xl border p-3.5 flex flex-col gap-2 ${
                      isPending
                        ? 'border-warning/40 bg-warning-container/25'
                        : !n.is_read
                          ? 'border-primary/35 bg-primary-container/15'
                          : 'border-outline-variant bg-surface-container-low'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {n.category === 'shift_early_close' && (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-warning-container text-on-warning-container border border-warning/30 text-[0.625rem] font-semibold">
                              <Clock size={10} aria-hidden="true" />
                              Tutup Lebih Awal
                            </span>
                          )}
                          {(n.category === 'stock_trend_weekly' || n.category === 'stock_trend_monthly') && (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-primary-container text-on-primary-container border border-signal-teal/30 text-[0.625rem] font-semibold">
                              <Sparkles size={10} aria-hidden="true" />
                              {n.category === 'stock_trend_monthly' ? 'Tren Bulanan' : 'Tren Mingguan'}
                            </span>
                          )}
                          {n.outlet_name && (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-surface-container-high text-on-surface-variant border border-outline-variant text-[0.625rem] font-medium">
                              <Building2 size={10} aria-hidden="true" />
                              {n.outlet_name}
                            </span>
                          )}
                          <span className="text-xs font-semibold text-on-surface break-words">{n.title}</span>
                          {isPending && (
                            <span className="px-1.5 py-0.5 rounded bg-warning-container text-on-warning-container border border-warning/30 text-[0.625rem] font-semibold">
                              Menunggu
                            </span>
                          )}
                          {n.approval_status === 'approved' && (
                            <span className="px-1.5 py-0.5 rounded bg-success-container text-on-success-container border border-success/30 text-[0.625rem] font-semibold">
                              Disetujui
                            </span>
                          )}
                          {n.approval_status === 'rejected' && (
                            <span className="px-1.5 py-0.5 rounded bg-error-container text-on-error-container border border-error/30 text-[0.625rem] font-semibold">
                              Ditolak
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-on-surface-variant mt-1 leading-relaxed break-words">
                          {n.message}
                        </p>
                        <div className="text-[0.6875rem] text-on-surface-variant font-mono mt-1">
                          {n.actor_name || 'Staf'} · {new Date(n.created_at).toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-end gap-2">
                      {(n.category === 'stock_trend_weekly' || n.category === 'stock_trend_monthly') && onOpenStockTrends && (
                        <button
                          type="button"
                          onClick={() => {
                            setShowNotifications(false);
                            onOpenStockTrends();
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-primary-container text-on-primary-container border border-signal-teal/30 text-[0.6875rem] font-semibold cursor-pointer hover:opacity-90"
                        >
                          <BarChart3 size={12} aria-hidden="true" />
                          <span>Buka Laporan</span>
                        </button>
                      )}
                      {isPending ? (
                        <>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              setPendingNotifAction({ id: n.id, title: n.title, action: 'reject' })
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-error/30 bg-error-container/50 hover:bg-error-container text-on-error-container text-xs font-semibold cursor-pointer disabled:opacity-50"
                          >
                            <X size={12} aria-hidden="true" />
                            <span>Tolak</span>
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              setPendingNotifAction({ id: n.id, title: n.title, action: 'approve' })
                            }
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
                          >
                            <Check size={12} aria-hidden="true" />
                            <span>Setujui &amp; Aktifkan</span>
                          </button>
                        </>
                      ) : !n.is_read ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleNotificationAction(n.id, 'mark_read')}
                          className="px-2.5 py-1 rounded-lg border border-outline-variant bg-surface-container-lowest hover:bg-surface-container-high text-on-surface text-[0.6875rem] font-semibold cursor-pointer disabled:opacity-50"
                        >
                          Tandai dibaca
                        </button>
                      ) : null}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </ModalDialog>
      )}

      <ConfirmDialog
        id="owner-notif-action-confirm-dialog"
        open={Boolean(pendingNotifAction)}
        title={
          pendingNotifAction?.action === 'reject'
            ? 'Tolak Pengajuan Diskon?'
            : 'Setujui & Aktifkan Diskon?'
        }
        description={
          pendingNotifAction
            ? pendingNotifAction.action === 'reject'
              ? `Tolak pengajuan "${pendingNotifAction.title}"? Pengajuan tidak akan diaktifkan di kasir.`
              : `Setujui "${pendingNotifAction.title}"? Promo akan langsung aktif dan memengaruhi harga transaksi di kasir.`
            : ''
        }
        confirmLabel={
          pendingNotifAction?.action === 'reject' ? 'Ya, Tolak' : 'Ya, Setujui & Aktifkan'
        }
        tone={pendingNotifAction?.action === 'reject' ? 'danger' : 'primary'}
        busy={Boolean(pendingNotifAction && busyNotifId === pendingNotifAction.id)}
        onConfirm={() => {
          if (!pendingNotifAction) return;
          const target = pendingNotifAction;
          setPendingNotifAction(null);
          void handleNotificationAction(target.id, target.action);
        }}
        onCancel={() => setPendingNotifAction(null)}
      />

      <ConfirmDialog
        id="app-shell-switch-outlet-confirm-dialog"
        open={Boolean(pendingSwitchOutlet)}
        title="Pindah Cabang Aktif?"
        description={
          pendingSwitchOutlet
            ? `Pindah ke cabang "${pendingSwitchOutlet.name}"? Keranjang, pilihan diskon/member, dan draft form yang belum tersimpan akan di-reset.`
            : ''
        }
        confirmLabel="Ya, Pindah Cabang"
        busy={switchingOutlet}
        onConfirm={() => {
          if (!pendingSwitchOutlet) return;
          const targetId = pendingSwitchOutlet.id;
          setPendingSwitchOutlet(null);
          onSwitchOutlet?.(targetId);
        }}
        onCancel={() => setPendingSwitchOutlet(null)}
      />

      <ConfirmDialog
        id="app-shell-logout-confirm-dialog"
        open={confirmLogoutOpen}
        title="Keluar dari Akun?"
        description="Sesi akun Anda akan berakhir dan keranjang ditahan offline di perangkat ini akan dibersihkan."
        confirmLabel="Ya, Keluar"
        tone="danger"
        onConfirm={() => {
          setConfirmLogoutOpen(false);
          void handleLogout();
        }}
        onCancel={() => setConfirmLogoutOpen(false)}
      />
    </div>
  );
}
