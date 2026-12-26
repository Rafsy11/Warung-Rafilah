"use client";

import { useDeferredEffect } from '@/lib/useDeferredEffect';
import type { CashSession, Discount, OutletSummary } from '@/types/api';
import React, { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import AppShell from '@/components/layout/AppShell';
import { Banknote, AlertTriangle, X, CloudOff, RefreshCw, Trash2, Printer } from 'lucide-react';

import dynamic from 'next/dynamic';
import CartTable from '@/components/pos/CartTable';
import PaymentPanel, { type PaymentMethod } from '@/components/pos/PaymentPanel';
import { useGlobalHotkeys } from '@/lib/keyboard/useGlobalHotkeys';
import { extractApiError } from '@/lib/api/client';
import { printReceipt, type WarungReceiptData } from '@/lib/print/receipt';
import {
  DEFAULT_DEVICE_PREFERENCES,
  DEVICE_PREFS_CHANGED_EVENT,
  readDevicePreferences,
  resolveEffectivePrintSettings,
  type DevicePrintPreferences,
} from '@/lib/device/device-preferences';
import { useDeviceEnvironment } from '@/hooks/useDeviceEnvironment';
import { useScreenWakeLock } from '@/hooks/useScreenWakeLock';
import type { CartItem } from '@/types/pos';
import { type PosMode, isAgentModeRequested, sanitizePosMode } from '@/lib/pos/mode';
import {
  addScannedProductToCart,
  computeEffectiveStock,
  reconcileCartWithStock,
  resolveProductStock,
  updateCartQuantity,
  type ProductStockSnapshot,
} from '@/lib/pos/cart-stock';
import {
  clearProductCache,
  getProductByBarcodeLocal,
  refreshProductCache,
  setDesktopDiscountsSnapshot,
  setDesktopScopeContext,
  setDesktopStoreSettingsSnapshot,
  setProductCacheScope,
} from '@/lib/cache/product-cache';
import {
  buildOfflineScopeKey,
  generateOfflineReceiptCode,
  idbDeleteOfflineSale,
  idbListOfflineSales,
  idbLoadDiscounts,
  idbRequeueOfflineSale,
  idbSaveDiscounts,
  idbSaveOfflineSale,
  isNetworkCheckoutError,
  replayOutboxSequentially,
  type OfflineSaleOutboxEntry,
} from '@/lib/cache/offline-db';
import {
  isTauriDesktop,
  offlineCheckoutCash,
  offlineSyncExchangeGrant,
  offlineSyncNow,
} from '@/lib/desktop/tauri-bridge';
import { buildPosStorageKey } from '@/lib/pos/storage-keys';
import {
  holdCart,
  loadHeldCarts,
  popHeldCart,
  removeHeldCart,
  saveHeldCarts,
  type HeldCart,
} from '@/lib/pos/held-carts';
import ModalDialog from '@/components/ui/ModalDialog';
import WhatsAppReceiptActions from '@/components/pos/WhatsAppReceiptActions';
import {
  DEFAULT_LOYALTY_PROGRAM,
  LOYALTY_SETTINGS_EVENT,
  LOYALTY_SETTINGS_STORAGE_KEY,
  computeLoyaltySaleEffect,
  type LoyaltyCustomerRecord,
  type LoyaltyProgramConfig,
} from '@/lib/loyalty/whatsapp-receipt';
import { useToast } from '@/components/ui/ToastProvider';
import { useStoreSettings } from '@/components/providers/StoreSettingsProvider';
import OnboardingChecklist from '@/components/pos/OnboardingChecklist';
import type { ExpiringProductItem } from '@/components/pos/ExpiryAlertModal';
import type { LowStockAlertItem } from '@/components/pos/LowStockAlertModal';
import { classifyStockLevel } from '@/lib/pos/stock-alerts';
import { jakartaDate } from '@/lib/date';
import { getAllCachedProducts } from '@/lib/cache/product-cache';

const AdminWorkspace = dynamic(() => import('@/components/pos/AdminWorkspace'), { ssr: false });
const WarehouseStockView = dynamic(() => import('@/components/pos/WarehouseStockView'), { ssr: false });
const QrisPaymentModal = dynamic(() => import('@/components/pos/QrisPaymentModal'), { ssr: false });
const CashSessionModal = dynamic(() => import('@/components/pos/CashSessionModal'), { ssr: false });
const AIAssistant = dynamic(() => import('@/components/pos/AIAssistant'), { ssr: false });
const QuickAddProductModal = dynamic(() => import('@/components/pos/QuickAddProductModal'), { ssr: false });
const KeyboardShortcutsModal = dynamic(() => import('@/components/pos/KeyboardShortcutsModal'), { ssr: false });
const CalculatorModal = dynamic(() => import('@/components/pos/CalculatorModal'), { ssr: false });
const ShiftSalesModal = dynamic(() => import('@/components/pos/ShiftSalesModal'), { ssr: false });
const ExpiryAlertModal = dynamic(() => import('@/components/pos/ExpiryAlertModal'), { ssr: false });
const LowStockAlertModal = dynamic(() => import('@/components/pos/LowStockAlertModal'), { ssr: false });

const VISIBILITY_CATALOG_REFRESH_COOLDOWN_MS = 30_000;
const EXPIRY_ALERT_WINDOW_DAYS = 7;

function buildExpiryDismissKey(tenantId: string, outletId: string): string {
  return `pos-expiry-dismissed:${tenantId || 'default'}:${outletId || 'default'}`;
}

function buildLowStockDismissKey(tenantId: string, outletId: string): string {
  return `pos-low-stock-dismissed:${tenantId || 'default'}:${outletId || 'default'}`;
}

export default function PosDashboard() {
  const [mode, setMode]     = useState<PosMode>('warung');
  const [cart, setCart]     = useState<CartItem[]>([]);
  const cartRef             = useRef<CartItem[]>([]);
  const userIdRef           = useRef('');
  const tenantIdRef         = useRef('');
  const outletIdRef         = useRef('');
  const [discount, setDiscount] = useState<number>(0);
  const { environment } = useDeviceEnvironment();
  const [devicePrefs, setDevicePrefs] = useState<DevicePrintPreferences>(DEFAULT_DEVICE_PREFERENCES);
  const lastCatalogVisibilityRefreshRef = useRef<number>(0);

  const applyCart = useCallback((next: CartItem[]) => {
    cartRef.current = next;
    setCart(next);
    if (userIdRef.current) {
      try {
        localStorage.removeItem(
          buildPosStorageKey('pos-checkout', {
            tenantId: tenantIdRef.current,
            outletId: outletIdRef.current,
            userId: userIdRef.current,
          })
        );
      } catch {
        /* ignore storage errors */
      }
    }
  }, []);

  useEffect(() => {
    cartRef.current = cart;
  }, [cart]);
  const [activeDiscounts, setActiveDiscounts] = useState<Discount[]>([]);
  const [loyaltyProgram, setLoyaltyProgram] = useState<LoyaltyProgramConfig>(DEFAULT_LOYALTY_PROGRAM);
  const [selectedCustomer, setSelectedCustomer] = useState<LoyaltyCustomerRecord | null>(null);
  const [redeemLoyaltyReward, setRedeemLoyaltyReward] = useState(false);
  const { showToast } = useToast();
  const { settings: storeSettings, refreshSettings, updateSettings } = useStoreSettings();
  const effectivePrintSettings = useMemo(
    () => resolveEffectivePrintSettings(storeSettings, devicePrefs),
    [storeSettings, devicePrefs]
  );
  const [adminInitialTab, setAdminInitialTab] = useState<'products' | 'settings' | 'procurement'>('products');
  const [hasCatalogProducts, setHasCatalogProducts] = useState(true);
  const [refreshingKasir, setRefreshingKasir] = useState(false);
  const [isOffline, setIsOffline] = useState(false);
  const [offlineOutbox, setOfflineOutbox] = useState<OfflineSaleOutboxEntry[]>([]);
  const [syncingOutbox, setSyncingOutbox] = useState(false);
  const [showOutboxModal, setShowOutboxModal] = useState(false);
  const outboxSyncBusyRef = useRef(false);
  const desktopGrantPairedKeyRef = useRef('');
  const inFlightCashStatusRef = useRef<Promise<void> | null>(null);
  const inFlightExpiringRef = useRef<Promise<void> | null>(null);
  const [pendingPrintReceipt, setPendingPrintReceipt] = useState<{
    receipt: WarungReceiptData;
    kickDrawerOnSkip: boolean;
  } | null>(null);

  const fetchActiveDiscounts = useCallback(async () => {
    const scopeKey = buildOfflineScopeKey(tenantIdRef.current, outletIdRef.current);
    try {
      const res = await fetch('/api/discounts?active=true');
      if (res.ok) {
        const data = await res.json();
        const items: Discount[] = data.items || [];
        setActiveDiscounts(items);
        setDesktopDiscountsSnapshot(scopeKey, items);
        void idbSaveDiscounts(scopeKey, items);
        return;
      }
    } catch (err) {
      console.warn('Error fetching active discounts, falling back to offline cache:', err);
    }
    const cached = await idbLoadDiscounts(scopeKey);
    if (cached.length > 0) {
      setActiveDiscounts(cached);
    }
  }, []);

  const fetchLoyaltyProgram = useCallback(async () => {
    try {
      const res = await fetch('/api/loyalty/settings', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        if (data.program) {
          const nextProgram = data.program as LoyaltyProgramConfig;
          setLoyaltyProgram(nextProgram);
          if (!nextProgram.enabled) {
            setSelectedCustomer(null);
            setRedeemLoyaltyReward(false);
          }
        }
      }
    } catch {
      // Keep default loyalty settings offline
    }
  }, []);

  useEffect(() => {
    const onLoyaltyUpdated = (e: Event) => {
      const detail = (e as CustomEvent<LoyaltyProgramConfig | undefined>).detail;
      if (detail && typeof detail.enabled === 'boolean') {
        setLoyaltyProgram(detail);
        if (!detail.enabled) {
          setSelectedCustomer(null);
          setRedeemLoyaltyReward(false);
        }
      } else {
        void fetchLoyaltyProgram();
      }
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === LOYALTY_SETTINGS_STORAGE_KEY) {
        void fetchLoyaltyProgram();
      }
    };
    window.addEventListener(LOYALTY_SETTINGS_EVENT, onLoyaltyUpdated);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(LOYALTY_SETTINGS_EVENT, onLoyaltyUpdated);
      window.removeEventListener('storage', onStorage);
    };
  }, [fetchLoyaltyProgram]);

  useDeferredEffect(() => {
    if (mode === 'warung') {
      void fetchActiveDiscounts();
      void fetchLoyaltyProgram();
    }
  }, [mode, fetchActiveDiscounts, fetchLoyaltyProgram]);

  useDeferredEffect(() => {
    setDesktopStoreSettingsSnapshot(storeSettings);
  }, [storeSettings]);

  // Reset discount when cart is empty
  useDeferredEffect(() => {
    if (cart.length === 0) {
      setDiscount(0);
    }
  }, [cart.length]);

  const [paying, setPaying] = useState(false);
  const [userRole, setUserRole] = useState<string>('');
  const [userId, setUserId] = useState('');
  const [tenantId, setTenantId] = useState('');
  const [outletId, setOutletId] = useState('');
  const [outlets, setOutlets] = useState<OutletSummary[]>([]);
  const [switchingOutlet, setSwitchingOutlet] = useState(false);
  const draftReady = useRef(false);
  const checkoutBusy = useRef(false);

  useEffect(() => {
    outletIdRef.current = outletId;
  }, [outletId]);
  const [scannedBarcode, setScannedBarcode] = useState<{ code: string; timestamp: number } | null>(null);
  const [quickAddBarcode, setQuickAddBarcode] = useState<string | null>(null);
  const [pendingQrisSale, setPendingQrisSale] = useState<{
    receipt?: WarungReceiptData;
    id: string;
    transaction_code: string;
    total_amount: number;
    original_amount: number;
    discount?: number;
    payment_received?: number;
    change_given?: number;
    split_cash_amount?: number;
    split_qris_amount?: number;
    items: { name: string; qty: number; unit_price: number; subtotal: number }[];
  } | null>(null);
  const lastReceiptRef = useRef<WarungReceiptData | null>(null);
  const userNameRef    = useRef<string>('Kasir');

  const [activeSession, setActiveSession] = useState<CashSession | null>(null);
  const [checkingSession, setCheckingSession] = useState(true);
  const [showCloseSessionModal, setShowCloseSessionModal] = useState(false);
  const [logoutAfterShiftClose, setLogoutAfterShiftClose] = useState(false);
  const [adminRefreshSignal, setAdminRefreshSignal] = useState(0);

  const [cashStatus, setCashStatus] = useState<{
    session_id?: string;
    status: 'healthy' | 'critical';
    alerts: string[];
    recommendations: string[];
    current_cash: number;
    starting_cash?: number;
    cash_sales?: number;
    qris_sales?: number;
    qris_cash_change?: number;
    transfer_sales?: number;
    total_cash_in?: number;
    total_cash_out?: number;
    total_cash_opex?: number;
    voided_sales_total?: number;
  } | null>(null);
  const [cashMovements, setCashMovements] = useState<Array<{
    id: string;
    movement_type: 'cash_in' | 'cash_out';
    amount: number;
    reason: string;
    created_by_name: string;
    created_at: string;
  }>>([]);
  const [cashMoveType, setCashMoveType] = useState<'cash_in' | 'cash_out'>('cash_out');
  const [cashMoveAmountRaw, setCashMoveAmountRaw] = useState('');
  const [cashMoveReason, setCashMoveReason] = useState('');
  const [cashMoveBusy, setCashMoveBusy] = useState(false);
  const [cashMoveError, setCashMoveError] = useState('');
  const [showKasDetail, setShowKasDetail] = useState(false);
  const [cashAlertDismissed, setCashAlertDismissed] = useState(false);
  const [isAiOpen, setIsAiOpen] = useState(false);
  const [isShortcutsOpen, setIsShortcutsOpen] = useState(false);
  const [isCalculatorOpen, setIsCalculatorOpen] = useState(false);
  const [isShiftHistoryOpen, setIsShiftHistoryOpen] = useState(false);
  const [isPaymentDrawerOpen, setIsPaymentDrawerOpen] = useState(false);
  const [heldCarts, setHeldCarts] = useState<HeldCart[]>([]);
  const [expiringItems, setExpiringItems] = useState<ExpiringProductItem[]>([]);
  const [showExpiryModal, setShowExpiryModal] = useState(false);
  const expiryPromptedScopeRef = useRef('');
  const [lowStockAlertItems, setLowStockAlertItems] = useState<LowStockAlertItem[]>([]);
  const [showLowStockModal, setShowLowStockModal] = useState(false);
  const lowStockPromptedScopeRef = useRef('');

  const fetchExpiringAlertItems = useCallback(async () => {
    if (inFlightExpiringRef.current) return inFlightExpiringRef.current;
    const task = (async () => {
      try {
        const res = await fetch(`/api/products/expiring-soon?days=${EXPIRY_ALERT_WINDOW_DAYS}`, {
          cache: 'no-store',
        });
        if (!res.ok) return;
        const data = await res.json();
        setExpiringItems(Array.isArray(data.items) ? (data.items as ExpiringProductItem[]) : []);
      } catch {
        // Non-blocking alert fetch
      } finally {
        inFlightExpiringRef.current = null;
      }
    })();
    inFlightExpiringRef.current = task;
    return task;
  }, []);


  const fetchCashStatus = useCallback(async () => {
    if (inFlightCashStatusRef.current) return inFlightCashStatusRef.current;
    const task = (async () => {
      try {
        const res = await fetch('/api/cashier-sessions/cash-status');
        if (res.ok) {
          const data = await res.json();
          if (data.active_session) {
            // If status changes from previous status, automatically un-dismiss the banner
            setCashStatus(prev => {
              if (prev?.status !== data.status) {
                setCashAlertDismissed(false);
              }
              return {
                session_id: data.session_id,
                status: data.status,
                alerts: data.alerts,
                recommendations: data.recommendations,
                current_cash: data.current_cash,
                starting_cash: data.starting_cash,
                cash_sales: data.cash_sales,
                qris_sales: data.qris_sales,
                qris_cash_change: data.qris_cash_change,
                transfer_sales: data.transfer_sales,
                total_cash_in: data.total_cash_in,
                total_cash_out: data.total_cash_out,
                total_cash_opex: data.total_cash_opex,
                voided_sales_total: data.voided_sales_total,
              };
            });
          } else {
            setCashStatus(null);
          }
        }
      } catch (err) {
        console.error('Error fetching cash drawer status:', err);
      } finally {
        inFlightCashStatusRef.current = null;
      }
    })();
    inFlightCashStatusRef.current = task;
    return task;
  }, []);

  // Mode change handler with localStorage persistence
  const handleModeChange = useCallback((newMode: PosMode) => {
    const safeMode = sanitizePosMode(newMode, userRole, false);
    setMode(safeMode);
    try {
      localStorage.setItem('pos_preferred_mode', safeMode);
    } catch { /* ignore */ }
  }, [userRole]);

  const exchangeDesktopSessionGrant = useCallback(
    async (opts?: { force?: boolean; tId?: string; oId?: string; uId?: string }): Promise<boolean> => {
      if (typeof window === 'undefined' || !isTauriDesktop()) return false;
      const tId = opts?.tId ?? tenantIdRef.current;
      const oId = opts?.oId ?? outletIdRef.current;
      const uId = opts?.uId ?? userIdRef.current;
      if (!tId || !oId || !uId) return false;
      const scopePairKey = `${tId}:${oId}:${uId}`;
      if (!opts?.force && desktopGrantPairedKeyRef.current === scopePairKey) {
        return true;
      }
      try {
        const grantRes = await fetch('/api/auth/desktop-grant', {
          method: 'POST',
          cache: 'no-store',
        });
        if (!grantRes.ok) return false;
        const grantData = (await grantRes.json()) as { code?: string };
        if (!grantData.code) return false;
        await offlineSyncExchangeGrant(window.location.origin, grantData.code);
        desktopGrantPairedKeyRef.current = scopePairKey;
        return true;
      } catch (err) {
        console.warn('Desktop session grant exchange failed:', err);
        return false;
      }
    },
    []
  );

  // Fetch current user details on load to get the role (guarded against StrictMode duplicate bootstrap)
  const bootstrapDoneRef = useRef(false);
  useEffect(() => {
    if (bootstrapDoneRef.current) return;
    bootstrapDoneRef.current = true;
    fetch('/api/auth/me')
      .then(res => res.json())
      .then(data => {
        if (data.role) {
          const nextTenantId = typeof data.tenant_id === 'string' ? data.tenant_id : '';
          const nextOutletId = typeof data.outlet_id === 'string' ? data.outlet_id : '';
          tenantIdRef.current = nextTenantId;
          outletIdRef.current = nextOutletId;
          setTenantId(nextTenantId);
          setOutletId(nextOutletId);
          if (Array.isArray(data.outlets)) {
            setOutlets(data.outlets as OutletSummary[]);
          }
          setDesktopScopeContext({
            tenantId: nextTenantId,
            outletId: nextOutletId,
            tenantName: typeof data.tenant_name === 'string' ? data.tenant_name : '',
            outletName: typeof data.outlet_name === 'string' ? data.outlet_name : '',
            userId: typeof data.id === 'string' ? data.id : '',
            username: typeof data.username === 'string' ? data.username : '',
            fullName: typeof data.full_name === 'string' ? data.full_name : '',
            userRole: typeof data.role === 'string' ? data.role : 'cashier',
          });
          setProductCacheScope(nextTenantId, nextOutletId);
          setUserRole(data.role);
          setUserId(data.id);
          userIdRef.current = data.id;
          if (isTauriDesktop()) {
            void exchangeDesktopSessionGrant({
              tId: nextTenantId,
              oId: nextOutletId,
              uId: data.id,
            });
          }
          try {
            const savedMode = localStorage.getItem('pos_preferred_mode');
            const requestedMode = new URLSearchParams(window.location.search).get('mode');
            if (requestedMode !== null) {
              const nextMode = sanitizePosMode(requestedMode, data.role, false);
              setMode(nextMode);
              if (isAgentModeRequested(requestedMode)) {
                localStorage.setItem('pos_preferred_mode', nextMode);
              }
            } else {
              const nextMode = sanitizePosMode(savedMode, data.role, true);
              setMode(nextMode);
              if (isAgentModeRequested(savedMode)) {
                localStorage.setItem('pos_preferred_mode', nextMode);
              }
            }
          } catch { /* ignore */ }
        }
        if (data.full_name || data.username) {
          userNameRef.current = data.full_name || data.username;
        }
        // Check active session (warehouse role never opens cash register sessions)
        if (data.role !== 'warehouse') {
          fetch('/api/cashier-sessions/active')
            .then(res => res.json())
            .then(sData => {
              setActiveSession(sData.session);
              setCheckingSession(false);
              if (sData.session) {
                fetchCashStatus();
              }
            })
            .catch(() => setCheckingSession(false));
        } else {
          setCheckingSession(false);
        }

        // Check if catalog has at least 1 product for Day-1 onboarding
        if (data.role === 'owner') {
          fetch('/api/products?limit=1')
            .then(res => (res.ok ? res.json() : null))
            .then(pData => {
              if (pData && typeof pData.total === 'number') {
                setHasCatalogProducts(pData.total > 0);
              }
            })
            .catch(() => {});
        }
        void fetchExpiringAlertItems();
      })
      .catch(() => setCheckingSession(false));
  }, [fetchCashStatus, fetchExpiringAlertItems, exchangeDesktopSessionGrant]);

  const refreshOutlets = useCallback(async () => {
    try {
      const res = await fetch('/api/outlets', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.items)) {
          setOutlets(data.items as OutletSummary[]);
        }
      }
    } catch {
      // Ignore transient refresh failure
    }
  }, []);

  const handleSwitchOutlet = useCallback(
    async (targetOutletId: string) => {
      if (switchingOutlet || targetOutletId === outletId) return;
      if (paying || checkoutBusy.current || pendingQrisSale) {
        showToast('Selesaikan atau batalkan transaksi berjalan sebelum berpindah cabang.', 'warning');
        return;
      }
      setSwitchingOutlet(true);
      try {
        const res = await fetch('/api/auth/switch-outlet', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ outlet_id: targetOutletId }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          showToast(data?.error?.message || 'Gagal berpindah cabang.', 'error');
          return;
        }
        draftReady.current = false;
        applyCart([]);
        setDiscount(0);
        setSelectedCustomer(null);
        setRedeemLoyaltyReward(false);
        setPendingPrintReceipt(null);
        setOutletId(targetOutletId);
        expiryPromptedScopeRef.current = '';
        setShowExpiryModal(false);
        clearProductCache();
        setDesktopScopeContext({
          tenantId,
          outletId: targetOutletId,
          outletName: typeof data.outlet_name === 'string' ? data.outlet_name : '',
        });
        setProductCacheScope(tenantId, targetOutletId);
        if (isTauriDesktop()) {
          void exchangeDesktopSessionGrant({
            force: true,
            tId: tenantId,
            oId: targetOutletId,
            uId: userId,
          });
        }

        await Promise.all([
          refreshSettings(true),
          refreshProductCache(true),
          fetchActiveDiscounts(),
          refreshOutlets(),
          fetchExpiringAlertItems(),
        ]);

        const sessionRes = await fetch('/api/cashier-sessions/active', { cache: 'no-store' });
        if (sessionRes.ok) {
          const sData = await sessionRes.json();
          setActiveSession(sData.session ?? null);
          if (sData.session) {
            void fetchCashStatus();
          } else {
            setCashStatus(null);
          }
        }

        showToast(`Berpindah ke cabang "${data.outlet_name || 'baru'}".`, 'success');
      } catch {
        showToast('Koneksi bermasalah saat berpindah cabang.', 'error');
      } finally {
        setSwitchingOutlet(false);
      }
    },
    [
      switchingOutlet,
      outletId,
      tenantId,
      paying,
      pendingQrisSale,
      showToast,
      applyCart,
      refreshSettings,
      fetchActiveDiscounts,
      refreshOutlets,
      fetchCashStatus,
      fetchExpiringAlertItems,
      exchangeDesktopSessionGrant,
      userId,
    ]
  );

  // Trigger non-spammy proactive expiry alert modal once per scope/session after shift is active
  useDeferredEffect(() => {
    if (!userId || checkingSession || !activeSession) return;
    if (pendingQrisSale || quickAddBarcode) return;
    if (expiringItems.length === 0) return;
    const scopeKey = `${tenantId}:${outletId}`;
    if (expiryPromptedScopeRef.current === scopeKey) return;
    try {
      const dismissedDate = localStorage.getItem(buildExpiryDismissKey(tenantId, outletId));
      if (dismissedDate === jakartaDate()) {
        expiryPromptedScopeRef.current = scopeKey;
        return;
      }
    } catch {
      // ignore storage errors
    }
    expiryPromptedScopeRef.current = scopeKey;
    setShowExpiryModal(true);
  }, [userId, tenantId, outletId, checkingSession, activeSession, pendingQrisSale, quickAddBarcode, expiringItems.length]);

  // Proactive daily low-stock modal (Owner only here; Warehouse handles its own view) — never stacks/chains behind ExpiryAlertModal on the same load
  useDeferredEffect(() => {
    if (!userId || userRole !== 'owner' || checkingSession || !activeSession) return;
    if (showExpiryModal || pendingQrisSale || quickAddBarcode) return;
    const scopeKey = `${tenantId}:${outletId}`;
    if (expiryPromptedScopeRef.current === scopeKey) return;
    if (lowStockPromptedScopeRef.current === scopeKey) return;
    const cached = getAllCachedProducts();
    const flagged = cached.filter(
      p => classifyStockLevel(p.stock_qty, p.reorder_threshold) !== 'ok'
    );
    if (flagged.length === 0) return;
    try {
      const dismissedDate = localStorage.getItem(buildLowStockDismissKey(tenantId, outletId));
      if (dismissedDate === jakartaDate()) {
        lowStockPromptedScopeRef.current = scopeKey;
        return;
      }
    } catch {
      // ignore storage errors
    }
    lowStockPromptedScopeRef.current = scopeKey;
    setLowStockAlertItems(flagged);
    setShowLowStockModal(true);
  }, [userId, userRole, tenantId, outletId, checkingSession, activeSession, showExpiryModal, pendingQrisSale, quickAddBarcode]);

  useDeferredEffect(() => {
    if (activeSession) {
      void fetchCashStatus();
    }
  }, [activeSession, fetchCashStatus]);


  useDeferredEffect(() => {
    if (userId) {
      setHeldCarts(loadHeldCarts(buildPosStorageKey('pos-held-carts', { tenantId, outletId, userId })));
    }
  }, [userId, tenantId, outletId]);

  useDeferredEffect(() => {
    setDevicePrefs(readDevicePreferences({ tenantId, outletId }));
  }, [tenantId, outletId]);

  useEffect(() => {
    const syncDevicePrefs = () => {
      setDevicePrefs(readDevicePreferences({ tenantId, outletId }));
    };
    window.addEventListener(DEVICE_PREFS_CHANGED_EVENT, syncDevicePrefs);
    window.addEventListener('storage', syncDevicePrefs);
    return () => {
      window.removeEventListener(DEVICE_PREFS_CHANGED_EVENT, syncDevicePrefs);
      window.removeEventListener('storage', syncDevicePrefs);
    };
  }, [tenantId, outletId]);

  useScreenWakeLock(
    mode === 'warung' &&
      Boolean(activeSession) &&
      devicePrefs.keep_screen_awake &&
      !environment.lowPowerMode
  );

  useEffect(() => {
    const handleVisibilityRefresh = () => {
      if (document.visibilityState !== 'visible') return;
      if (mode !== 'warung' || !userIdRef.current) return;
      if (!environment.online || environment.isConstrainedNetwork) return;
      const now = Date.now();
      if (now - lastCatalogVisibilityRefreshRef.current < VISIBILITY_CATALOG_REFRESH_COOLDOWN_MS) return;
      lastCatalogVisibilityRefreshRef.current = now;
      void refreshProductCache(true);
    };
    document.addEventListener('visibilitychange', handleVisibilityRefresh);
    return () => document.removeEventListener('visibilitychange', handleVisibilityRefresh);
  }, [mode, environment.online, environment.isConstrainedNetwork]);

  useEffect(() => {
    if (!pendingQrisSale) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [pendingQrisSale]);

  const syncCartStockFromCatalog = useCallback(async (notifyOnAdjust = true) => {
    const products = await refreshProductCache(true);
    if (!products.length || cartRef.current.length === 0) return;

    const stockMap = new Map<string, ProductStockSnapshot>();
    for (const product of products) {
      stockMap.set(product.id, resolveProductStock(product));
    }

    const { cart: reconciled, adjustments } = reconcileCartWithStock(cartRef.current, stockMap);
    if (reconciled !== cartRef.current) {
      applyCart(reconciled);
    }

    if (notifyOnAdjust && adjustments.length > 0) {
      const first = adjustments[0];
      const extra = adjustments.length > 1 ? ` (+${adjustments.length - 1} produk lain)` : '';
      if (first.outOfStock) {
        showToast(`Stok "${first.name}" saat ini habis${extra}. Hapus item sebelum pembayaran.`, 'warning');
      } else {
        showToast(`Qty "${first.name}" disesuaikan ke stok tersisa (${first.availableStock})${extra}.`, 'warning');
      }
    }
  }, [applyCart, showToast]);

  const handleHoldCurrentCart = useCallback(() => {
    const result = holdCart(heldCarts, cart, discount);
    if (!result.ok) {
      showToast(result.error || 'Gagal menahan transaksi.', 'error');
      return;
    }
    setHeldCarts(result.list);
    if (userId) saveHeldCarts(buildPosStorageKey('pos-held-carts', { tenantId, outletId, userId }), result.list);
    applyCart([]);
    setDiscount(0);
    showToast(`Transaksi diparkir (${result.held?.label}).`, 'info');
  }, [heldCarts, cart, discount, userId, tenantId, outletId, showToast, applyCart]);

  const handleRestoreHeldCart = useCallback((heldId: string) => {
    const { popped, remaining: withoutPopped } = popHeldCart(heldCarts, heldId);
    if (!popped) return;
    let nextHeldList = withoutPopped;
    if (cart.length > 0) {
      const parked = holdCart(withoutPopped, cart, discount, 'Keranjang sebelumnya');
      if (parked.ok) {
        nextHeldList = parked.list;
      }
    }
    setHeldCarts(nextHeldList);
    if (userId) saveHeldCarts(buildPosStorageKey('pos-held-carts', { tenantId, outletId, userId }), nextHeldList);
    applyCart(popped.items);
    setDiscount(popped.discount);
    showToast(`Transaksi "${popped.label}" dipulihkan.`, 'success');
    void syncCartStockFromCatalog(true);
  }, [heldCarts, cart, discount, userId, tenantId, outletId, showToast, applyCart, syncCartStockFromCatalog]);

  const handleDeleteHeldCart = useCallback((heldId: string) => {
    const removedEntry = heldCarts.find(h => h.id === heldId);
    const remaining = removeHeldCart(heldCarts, heldId);
    setHeldCarts(remaining);
    const storageKey = userId ? buildPosStorageKey('pos-held-carts', { tenantId, outletId, userId }) : '';
    if (storageKey) saveHeldCarts(storageKey, remaining);
    showToast(
      removedEntry ? `Antrean "${removedEntry.label}" dihapus.` : 'Antrean parkir dihapus.',
      'info',
      removedEntry
        ? {
            durationMs: 5000,
            action: {
              label: 'Urungkan',
              onClick: () => {
                setHeldCarts(prev => {
                  if (prev.some(item => item.id === removedEntry.id)) return prev;
                  const restored = [removedEntry, ...prev].slice(0, 5);
                  if (storageKey) saveHeldCarts(storageKey, restored);
                  return restored;
                });
              },
            },
          }
        : undefined
    );
  }, [heldCarts, userId, tenantId, outletId, showToast]);

  // ── Soft data refresh for Kasir header button (preserves active UI state) ───
  const handleSoftRefreshKasir = useCallback(async () => {
    if (refreshingKasir) return;
    setRefreshingKasir(true);
    try {
      await Promise.all([
        syncCartStockFromCatalog(true),
        fetchActiveDiscounts(),
        activeSession ? fetchCashStatus() : Promise.resolve(),
      ]);
      showToast('Data katalog, stok, dan diskon kasir diperbarui.', 'success');
    } catch {
      showToast('Gagal menyinkronkan data kasir. Periksa koneksi.', 'error');
    } finally {
      setRefreshingKasir(false);
    }
  }, [refreshingKasir, syncCartStockFromCatalog, fetchActiveDiscounts, activeSession, fetchCashStatus, showToast]);

  const handleSoftRefreshAdmin = useCallback(() => {
    setAdminRefreshSignal(prev => prev + 1);
    showToast('Data Admin diperbarui.', 'success');
  }, [showToast]);

  const handleCloseSessionForLogout = useCallback(() => {
    setLogoutAfterShiftClose(true);
    setShowCloseSessionModal(true);
  }, []);

  const handleLogoutFromSessionModal = useCallback(() => {
    setLogoutAfterShiftClose(false);
    setActiveSession(null);
    setShowCloseSessionModal(false);
    setCashStatus(null);
    window.dispatchEvent(
      new CustomEvent('fahinex-request-logout', { detail: { bypassShiftGuard: true } })
    );
  }, []);

  // ── Scoped right-click decrement on QuickPick tiles (fine-pointer mouse) ───
  const handleDecrementProductById = useCallback((productId: string) => {
    const existing = cartRef.current.find(item => item.id === productId);
    if (!existing) return;
    const result = updateCartQuantity(cartRef.current, productId, existing.qty - 1);
    if (result.status === 'removed' || result.status === 'updated') {
      applyCart(result.cart);
    }
  }, [applyCart]);

  // ── Mode switch ──────────────────────────────────────────────────────────────
  const handleF1 = useCallback(() => { handleModeChange('warung'); }, [handleModeChange]);
  const handleF2 = useCallback(() => {
    if (userRole === 'owner') {
      handleModeChange('admin');
    } else if (mode === 'warung') {
      const discountInput = document.getElementById('input-discount') as HTMLInputElement | null;
      if (discountInput) {
        const disclosure = discountInput.closest('details');
        if (disclosure) disclosure.open = true;
        discountInput.focus();
        discountInput.select();
      }
    }
  }, [userRole, mode, handleModeChange]);


  // ── Add manual / non-barcode item to cart ───────────────────────────────────
  const handleAddManualItem = useCallback((item: CartItem) => {
    applyCart([...cartRef.current, item]);
  }, [applyCart]);

  // ── Remove item from cart ────────────────────────────────────────────────────
  const handleRemove = useCallback((id: string) => {
    applyCart(cartRef.current.filter(item => item.id !== id));
  }, [applyCart]);

  const handleBulkRemove = useCallback((ids: string[]) => {
    applyCart(cartRef.current.filter(item => !ids.includes(item.id)));
  }, [applyCart]);

  // ── Change item quantity ─────────────────────────────────────────────────────
  const handleChangeQty = useCallback((id: string, newQty: number) => {
    const result = updateCartQuantity(cartRef.current, id, newQty);
    if (result.status === 'removed' || result.status === 'updated') {
      applyCart(result.cart);
      return;
    }
    if (result.status === 'clamped') {
      applyCart(result.cart);
      showToast(`Stok "${result.itemName}" hanya tersedia ${result.maxStock} unit.`, 'warning');
      return;
    }
    if (result.status === 'out_of_stock') {
      showToast(`Stok "${result.itemName}" habis. Hapus item dari keranjang.`, 'warning');
    }
  }, [applyCart, showToast]);

  // ── Barcode scan → product lookup (Warung only, with IndexedDB offline fallback) ──
  const handleScan = useCallback(async (barcode: string) => {
    const applyLocalProduct = (localProd: ReturnType<typeof getProductByBarcodeLocal>): boolean => {
      if (!localProd) return false;
      if (Number(localProd.sell_price) <= 0) {
        showToast(`Harga jual "${localProd.name}" belum diatur oleh Pemilik.`, 'warning');
        return true;
      }
      const result = addScannedProductToCart(cartRef.current, {
        id: localProd.id,
        barcode: localProd.barcode,
        name: localProd.name,
        price: localProd.sell_price,
        stock_qty: localProd.stock_qty,
        auto_convert_stock: localProd.auto_convert_stock,
        effective_stock: localProd.effective_stock,
      });
      if (result.cart !== cartRef.current) {
        applyCart(result.cart);
      }
      if (result.status === 'out_of_stock') {
        showToast(`Stok "${result.productName}" sedang habis (0).`, 'warning');
      } else if (result.status === 'max_reached') {
        showToast(
          `Stok "${result.productName}" hanya tersedia ${result.availableStock} unit (maksimal tercapai).`,
          'warning'
        );
      }
      return true;
    };

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      if (!applyLocalProduct(getProductByBarcodeLocal(barcode))) {
        showToast(`Mode offline: barcode "${barcode}" tidak ditemukan di katalog lokal.`, 'warning');
      }
      return;
    }

    try {
      const res = await fetch(`/api/products/lookup?barcode=${encodeURIComponent(barcode)}`);
      if (res.status === 404) {
        setQuickAddBarcode(barcode);
        return;
      }
      if (!res.ok) {
        showToast('Gagal membaca produk. Coba lagi.', 'error');
        return;
      }
      const { data } = await res.json();
      if (Number(data?.sell_price ?? data?.price ?? 0) <= 0) {
        showToast(`Harga jual "${data?.name || barcode}" belum diatur oleh Pemilik.`, 'warning');
        return;
      }
      const result = addScannedProductToCart(cartRef.current, data);

      if (result.cart !== cartRef.current) {
        applyCart(result.cart);
      }

      if (result.status === 'out_of_stock') {
        showToast(`Stok "${result.productName}" sedang habis (0).`, 'warning');
      } else if (result.status === 'max_reached') {
        showToast(
          `Stok "${result.productName}" hanya tersedia ${result.availableStock} unit (maksimal tercapai).`,
          'warning'
        );
      }
    } catch {
      if (applyLocalProduct(getProductByBarcodeLocal(barcode))) {
        showToast('Offline: produk diambil dari katalog lokal perangkat.', 'info');
      } else {
        showToast('Koneksi bermasalah dan produk tidak ada di katalog lokal.', 'error');
      }
    }
  }, [applyCart, showToast]);

  // ── Catalog selection with explicit quantity (from Kasir Tambah Barang modal) ─
  const handleAddCatalogItemWithQty = useCallback(async (barcode: string, qty: number) => {
    const safeQty = Math.max(1, Math.floor(qty));
    try {
      const res = await fetch(`/api/products/lookup?barcode=${encodeURIComponent(barcode)}`);
      if (res.status === 404) {
        setQuickAddBarcode(barcode);
        return;
      }
      if (!res.ok) {
        showToast('Gagal membaca produk dari katalog. Coba lagi.', 'error');
        return;
      }
      const { data } = await res.json();
      const existingBefore = cartRef.current.find(i => i.id === data.id);
      const targetQty = (existingBefore?.qty ?? 0) + safeQty;
      const firstStep = addScannedProductToCart(cartRef.current, data);

      if (firstStep.status === 'out_of_stock') {
        if (firstStep.cart !== cartRef.current) applyCart(firstStep.cart);
        showToast(`Stok "${firstStep.productName}" sedang habis (0).`, 'warning');
        return;
      }
      if (firstStep.status === 'max_reached') {
        if (firstStep.cart !== cartRef.current) applyCart(firstStep.cart);
        showToast(
          `Stok "${firstStep.productName}" hanya tersedia ${firstStep.availableStock} unit (maksimal tercapai).`,
          'warning'
        );
        return;
      }

      if (firstStep.item && targetQty > firstStep.item.qty) {
        const qtyStep = updateCartQuantity(firstStep.cart, firstStep.item.id, targetQty);
        applyCart(qtyStep.cart);
        if (qtyStep.status === 'clamped') {
          showToast(`Stok "${qtyStep.itemName}" hanya tersedia ${qtyStep.maxStock} unit.`, 'warning');
        }
        return;
      }

      applyCart(firstStep.cart);
    } catch {
      showToast('Koneksi bermasalah. Periksa server.', 'error');
    }
  }, [applyCart, showToast]);

  // ── Quick Add Product → inject into cart after save ────────────────────────
  const handleQuickAddSaved = useCallback((product: { id: string; barcode: string; name: string; price: number; stock: number }) => {
    setQuickAddBarcode(null);
    const stockInfo = computeEffectiveStock(product.stock, 0);
    applyCart([
      ...cartRef.current,
      {
        id:       product.id,
        barcode:  product.barcode,
        name:     product.name,
        qty:      1,
        price:    product.price,
        subtotal: product.price,
        basePrice: product.price,
        maxStock: stockInfo.maxStock,
        directStock: stockInfo.directStock,
        autoConvertStock: 0,
      },
    ]);
    void refreshProductCache(true);
    showToast(`"${product.name}" disimpan & ditambahkan ke keranjang.`, 'success');
  }, [applyCart, showToast]);

  // ── Barcode scan in Admin Mode ───────────────────────────────────────────────
  const handleAdminScan = useCallback((barcode: string) => {
    setScannedBarcode({ code: barcode, timestamp: Date.now() });
  }, []);

  useDeferredEffect(() => {
    if (!userId) return;
    let active = true;
    const storageScope = { tenantId, outletId, userId };
    const draftKey = buildPosStorageKey('pos-draft', storageScope);
    const receiptKey = buildPosStorageKey('pos-receipt', storageScope);
    const checkoutKey = buildPosStorageKey('pos-checkout', storageScope);
    try {
      const draft = JSON.parse(localStorage.getItem(draftKey) || 'null');
      if (draft) {
        const draftItems: CartItem[] = Array.isArray(draft.cart) ? draft.cart : [];
        applyCart(draftItems);
        setDiscount(draft.discount || 0);
        if (draftItems.length > 0) {
          void syncCartStockFromCatalog(true);
        }
      }
      const receipt = JSON.parse(localStorage.getItem(receiptKey) || 'null');
      if (receipt) lastReceiptRef.current = { ...receipt, timestamp: new Date(receipt.timestamp) };
    } catch { /* Corrupt local draft never affects server transactions. */ }
    draftReady.current = true;
    async function recover() {
      const journal = JSON.parse(localStorage.getItem(checkoutKey) || 'null');
      const recoverUuid = journal?.payload?.checkout_key ?? journal?.checkout_key;
      const res = await fetch('/api/sales/recover' + (recoverUuid ? '?key=' + encodeURIComponent(recoverUuid) : ''));
      if (!res.ok || !active) return;
      const { sale } = await res.json();
      if (!sale) return;
      const receipt = { ...sale.receipt, timestamp: new Date(sale.receipt.timestamp) };
      if (sale.status === 'pending') {
        setPendingQrisSale({ id: sale.saleId, transaction_code: sale.transaction_code, total_amount: receipt.total,
          original_amount: receipt.total + (receipt.discount || 0), discount: receipt.discount, items: receipt.items,
          payment_received: receipt.payment_received, change_given: receipt.change, split_cash_amount: receipt.split_cash_amount,
          split_qris_amount: receipt.split_qris_amount, receipt });
      } else {
        try { localStorage.removeItem(checkoutKey); } catch { /* Existing journal safely replays the same sale. */ }
        if (journal) applyCart([]);
        if (sale.status === 'completed') {
          lastReceiptRef.current = receipt;
          try { localStorage.setItem(receiptKey, JSON.stringify(receipt)); } catch { /* Receipt remains available in memory and on the server. */ }
          showToast('Transaksi sebelumnya sudah tersimpan. Struk dapat dicetak ulang.', 'success');
        }
      }
    }
    recover().catch(() => showToast('Pemulihan transaksi belum berhasil. Periksa koneksi lalu muat ulang.', 'error'));
    return () => { active = false; };
  }, [userId, tenantId, outletId, showToast, applyCart, syncCartStockFromCatalog]);

  useEffect(() => {
    if (userId && draftReady.current) {
      try {
        localStorage.setItem(
          buildPosStorageKey('pos-draft', { tenantId, outletId, userId }),
          JSON.stringify({ cart, discount })
        );
      }
      catch { /* Checkout separately requires a durable journal before sending. */ }
    }
  }, [userId, tenantId, outletId, cart, discount]);

  // ── Offline Outbox Loader & Auto-Replay ─────────────────────────────────────
  const reloadOfflineOutbox = useCallback(async () => {
    const scopeKey = buildOfflineScopeKey(tenantIdRef.current, outletIdRef.current);
    const list = await idbListOfflineSales(scopeKey);
    setOfflineOutbox(list);
    return list;
  }, []);

  const syncOfflineOutbox = useCallback(async (options?: { notifyEmpty?: boolean }) => {
    if (outboxSyncBusyRef.current) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      if (options?.notifyEmpty) {
        showToast('Perangkat masih offline. Sinkronisasi akan berjalan otomatis saat terhubung.', 'warning');
      }
      return;
    }

    const scopeKey = buildOfflineScopeKey(tenantIdRef.current, outletIdRef.current);

    if (isTauriDesktop()) {
      outboxSyncBusyRef.current = true;
      setSyncingOutbox(true);
      try {
        let report = await offlineSyncNow(scopeKey);
        if (report.status === 'auth_required') {
          const refreshed = await exchangeDesktopSessionGrant({ force: true });
          if (refreshed) {
            report = await offlineSyncNow(scopeKey);
          }
        }
        const remaining = await reloadOfflineOutbox();
        if (report.synced_count > 0) {
          showToast(
            `${report.synced_count} transaksi offline berhasil disinkronkan ke server.`,
            'success'
          );
          void refreshProductCache(true);
          void fetchCashStatus();
        }
        if (report.conflict_count > 0 || report.status === 'partial') {
          showToast(
            report.message || 'Beberapa transaksi offline perlu penyelesaian konflik.',
            'warning'
          );
          setShowOutboxModal(true);
        } else if (report.status === 'subscription_expired') {
          showToast(
            report.message ||
              'Langganan toko berakhir. Sinkronisasi dijeda sementara (data lokal tetap aman).',
            'warning'
          );
        } else if (report.status === 'shift_required') {
          showToast('Buka shift kasir terlebih dahulu sebelum menyinkronkan transaksi offline.', 'warning');
        } else if (report.status === 'auth_required') {
          showToast('Sesi sinkronisasi desktop perlu login ulang.', 'warning');
        } else if (report.status === 'offline' && options?.notifyEmpty) {
          showToast('Perangkat masih offline. Sinkronisasi akan berjalan otomatis saat terhubung.', 'warning');
        } else if (report.status === 'idle' && options?.notifyEmpty) {
          showToast('Tidak ada antrean transaksi offline yang menunggu sinkronisasi.', 'info');
        } else if (remaining.length === 0) {
          setShowOutboxModal(false);
        }
      } catch (err) {
        if (options?.notifyEmpty) {
          showToast(err instanceof Error ? err.message : 'Gagal menyinkronkan antrean desktop.', 'error');
        }
      } finally {
        outboxSyncBusyRef.current = false;
        setSyncingOutbox(false);
      }
      return;
    }

    const currentEntries = await idbListOfflineSales(scopeKey);
    const queuedCount = currentEntries.filter(e => e.status === 'queued' || e.status === 'syncing').length;
    if (queuedCount === 0) {
      setOfflineOutbox(currentEntries);
      if (options?.notifyEmpty) {
        showToast('Tidak ada antrean transaksi offline yang menunggu sinkronisasi.', 'info');
      }
      return;
    }

    outboxSyncBusyRef.current = true;
    setSyncingOutbox(true);
    try {
      const summary = await replayOutboxSequentially(
        currentEntries,
        async entry => {
          try {
            const res = await fetch('/api/sales', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(entry.payload),
            });
            const body = await res.json().catch(() => ({}));
            return { ok: res.ok, status: res.status, body };
          } catch (err) {
            return { ok: false, status: 0, networkError: isNetworkCheckoutError(err) };
          }
        },
        {
          onSynced: async entry => {
            await idbDeleteOfflineSale(entry.checkout_key);
          },
          onConflict: async (entry, code, message) => {
            await idbSaveOfflineSale({
              ...entry,
              status: 'conflict',
              attempts: entry.attempts + 1,
              conflict_code: code,
              last_error: message,
            });
          },
          onRetry: async (entry, message) => {
            await idbSaveOfflineSale({
              ...entry,
              status: 'queued',
              attempts: entry.attempts + 1,
              last_error: message,
            });
          },
        }
      );

      const remaining = await reloadOfflineOutbox();
      if (summary.syncedKeys.length > 0) {
        showToast(
          `${summary.syncedKeys.length} transaksi offline berhasil disinkronkan ke server.`,
          'success'
        );
        void refreshProductCache(true);
        void fetchCashStatus();
      }
      if (summary.conflictKeys.length > 0) {
        showToast(
          `${summary.conflictKeys.length} transaksi offline mengalami konflik stok/harga. Buka Antrean Offline untuk meninjau.`,
          'warning'
        );
        setShowOutboxModal(true);
      } else if (remaining.length === 0) {
        setShowOutboxModal(false);
      }
    } finally {
      outboxSyncBusyRef.current = false;
      setSyncingOutbox(false);
    }
  }, [reloadOfflineOutbox, showToast, fetchCashStatus, exchangeDesktopSessionGrant]);

  const handleRetryConflictEntry = useCallback(async (checkoutKey: string) => {
    const scopeKey = buildOfflineScopeKey(tenantIdRef.current, outletIdRef.current);
    await idbRequeueOfflineSale(checkoutKey, scopeKey);
    await reloadOfflineOutbox();
    await syncOfflineOutbox({ notifyEmpty: true });
  }, [reloadOfflineOutbox, syncOfflineOutbox]);

  const handleDiscardOutboxEntry = useCallback(async (checkoutKey: string) => {
    await idbDeleteOfflineSale(checkoutKey);
    const remaining = await reloadOfflineOutbox();
    if (remaining.length === 0) setShowOutboxModal(false);
    showToast('Transaksi dihapus dari antrean offline.', 'info');
  }, [reloadOfflineOutbox, showToast]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const initTimer = setTimeout(() => setIsOffline(!navigator.onLine), 0);
    const onOnline = () => {
      setIsOffline(false);
      void syncOfflineOutbox();
    };
    const onOffline = () => setIsOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      clearTimeout(initTimer);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [syncOfflineOutbox]);

  useDeferredEffect(() => {
    if (!tenantId && !outletId) return;
    void reloadOfflineOutbox().then(list => {
      if (list.some(e => e.status === 'queued') && typeof navigator !== 'undefined' && navigator.onLine) {
        void syncOfflineOutbox();
      }
    });
  }, [tenantId, outletId, reloadOfflineOutbox, syncOfflineOutbox]);

  // ── Warung checkout (with Offline-First CASH Outbox fallback) ───────────────
  const handleCheckout = useCallback(async (
    method: PaymentMethod,
    received: number,
    splitCash?: number,
    splitQris?: number
  ) => {
    if (cart.length === 0 || paying || checkoutBusy.current || pendingQrisSale) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false && method !== 'CASH') {
      showToast('Mode offline hanya mendukung pembayaran Tunai. Hubungkan internet untuk QRIS, Transfer, atau Gabungan.', 'warning');
      return;
    }
    checkoutBusy.current = true;
    setPaying(true);
    try {
      const total       = cart.reduce((s, i) => s + i.subtotal, 0);
      const netBeforeReward = Math.max(0, total - discount);
      const loyaltyEval = selectedCustomer
        ? computeLoyaltySaleEffect({
            program: loyaltyProgram,
            currentBalance: selectedCustomer.stamp_balance,
            netBeforeReward,
            redeemRequested: redeemLoyaltyReward,
          })
        : null;
      const loyaltyDiscount = loyaltyEval?.rewardDiscount ?? 0;
      const finalTotal  = Math.max(0, netBeforeReward - loyaltyDiscount);
      const change_given = (method === 'CASH' || method === 'QRIS') ? Math.max(0, received - finalTotal) : 0;
      const serializedItems = cart.map(i => {
        const isManual = i.id.startsWith('custom-');
        return isManual
          ? {
              is_manual: true,
              custom_name: i.name || 'Item Manual',
              quantity: i.qty,
              unit_price: i.price,
              subtotal: i.subtotal,
            }
          : {
              product_id: i.id,
              is_manual: false,
              quantity: i.qty,
              unit_price: i.price,
              subtotal: i.subtotal,
              barcode: i.barcode || undefined,
              name: i.name || undefined,
            };
      });

      const cartFingerprint = JSON.stringify({
        total,
        discount,
        customer_id: selectedCustomer?.id ?? null,
        redeem_loyalty_reward: Boolean(selectedCustomer && redeemLoyaltyReward && loyaltyEval?.canRedeem),
        method,
        received: method === 'SPLIT' ? (splitCash || 0) : received,
        splitCash: method === 'SPLIT' ? splitCash : undefined,
        splitQris: method === 'SPLIT' ? splitQris : undefined,
        items: serializedItems,
      });

      let payload = {
        checkout_key: crypto.randomUUID(),
        total_amount:     total,
        discount:         discount,
        payment_method:   method,
        payment_received: method === 'SPLIT' ? (splitCash || 0) : received,
        change_given,
        split_cash_amount: method === 'SPLIT' ? splitCash : undefined,
        split_qris_amount: method === 'SPLIT' ? splitQris : undefined,
        customer_id: selectedCustomer?.id ?? undefined,
        redeem_loyalty_reward: Boolean(selectedCustomer && redeemLoyaltyReward && loyaltyEval?.canRedeem),
        items: serializedItems,
      };
      const storageScope = { tenantId, outletId, userId };
      const journalKey = buildPosStorageKey('pos-checkout', storageScope);
      const receiptStorageKey = buildPosStorageKey('pos-receipt', storageScope);
      try {
        const previousAttempt = localStorage.getItem(journalKey);
        if (previousAttempt) {
          const parsedAttempt = JSON.parse(previousAttempt) as { fingerprint?: string; payload?: typeof payload };
          if (parsedAttempt?.fingerprint === cartFingerprint && parsedAttempt.payload) {
            payload = parsedAttempt.payload;
          } else {
            localStorage.removeItem(journalKey);
          }
        }
        localStorage.setItem(journalKey, JSON.stringify({ fingerprint: cartFingerprint, payload }));
      } catch {
        /* Proceed without localStorage journal when unavailable */
      }

      const enqueueOfflineCashSale = async () => {
        const scopeKey = buildOfflineScopeKey(tenantIdRef.current, outletIdRef.current);
        const offlineCode = generateOfflineReceiptCode();
        const receiptItems = cart.map(i => ({
          name: i.name,
          qty: i.qty,
          unit_price: i.price,
          subtotal: i.subtotal,
        }));
        const entry: OfflineSaleOutboxEntry = {
          checkout_key: payload.checkout_key,
          scopeKey,
          offline_receipt_code: offlineCode,
          created_at: new Date().toISOString(),
          status: 'queued',
          attempts: 0,
          payload: {
            checkout_key: payload.checkout_key,
            total_amount: payload.total_amount,
            discount: payload.discount,
            payment_method: 'CASH',
            payment_received: payload.payment_received,
            change_given: payload.change_given,
            customer_id: payload.customer_id ?? null,
            redeem_loyalty_reward: payload.redeem_loyalty_reward,
            items: payload.items,
          },
          receipt_snapshot: {
            cashier: userNameRef.current || 'Kasir',
            items: receiptItems,
            total: finalTotal,
            discount,
            payment_received: payload.payment_received,
            change: change_given,
          },
        };
        if (isTauriDesktop()) {
          try {
            await offlineCheckoutCash({
              scope_key: scopeKey,
              checkout_key: payload.checkout_key,
              offline_receipt_code: offlineCode,
              cashier_name: entry.receipt_snapshot.cashier,
              total_amount: payload.total_amount,
              discount: payload.discount,
              payment_received: payload.payment_received,
              change_given: payload.change_given,
              customer_id: payload.customer_id ?? null,
              redeem_loyalty_reward: payload.redeem_loyalty_reward,
              items: payload.items.map(item => ({
                product_id: 'product_id' in item ? (item.product_id ?? null) : null,
                is_manual: Boolean(item.is_manual),
                custom_name: 'custom_name' in item ? (item.custom_name ?? null) : null,
                quantity: item.quantity,
                unit_price: item.unit_price,
                subtotal: item.subtotal,
                barcode: 'barcode' in item ? (item.barcode ?? null) : null,
                name: 'name' in item ? (item.name ?? null) : null,
              })),
            });
          } catch (sqliteErr) {
            console.warn('offlineCheckoutCash failed, attempting outbox enqueue fallback:', sqliteErr);
            try {
              await idbSaveOfflineSale(entry);
              showToast(
                'Katalog offline belum tersinkron penuh; transaksi disimpan langsung ke antrean outbox.',
                'warning'
              );
            } catch (queueErr) {
              const msg =
                queueErr instanceof Error
                  ? queueErr.message
                  : sqliteErr instanceof Error
                    ? sqliteErr.message
                    : 'Penyimpanan offline desktop belum siap.';
              showToast(`Gagal menyimpan transaksi offline: ${msg}`, 'error');
              throw queueErr;
            }
          }
        } else {
          await idbSaveOfflineSale(entry);
        }
        await reloadOfflineOutbox();
        try { localStorage.removeItem(journalKey); } catch { /* ignore */ }

        const offlineReceipt: WarungReceiptData = {
          type: 'warung',
          transaction_code: offlineCode,
          cashier: entry.receipt_snapshot.cashier,
          items: receiptItems,
          total: finalTotal,
          discount,
          payment_method: 'CASH',
          payment_received: payload.payment_received,
          change: change_given,
          timestamp: new Date(),
          offline_pending: true,
        };
        lastReceiptRef.current = offlineReceipt;
        try { localStorage.setItem(receiptStorageKey, JSON.stringify(offlineReceipt)); } catch { /* ignore */ }
        if (storeSettings.auto_print_receipt) {
          printReceipt(offlineReceipt, effectivePrintSettings);
        } else {
          setPendingPrintReceipt({
            receipt: offlineReceipt,
            kickDrawerOnSkip: true,
          });
        }
        applyCart([]);
        showToast(
          `Transaksi Tunai (${offlineCode}) disimpan di antrean offline. Sinkronisasi otomatis berjalan saat online.`,
          'warning'
        );
      };

      if (typeof navigator !== 'undefined' && navigator.onLine === false && method === 'CASH') {
        await enqueueOfflineCashSale();
        return;
      }

      let res: Response;
      try {
        res = await fetch('/api/sales', {
          method:  'POST',
          headers: { 'Content-Type': 'application/json' },
          body:    JSON.stringify(payload),
        });
      } catch (networkErr) {
        if (method === 'CASH' && isNetworkCheckoutError(networkErr)) {
          await enqueueOfflineCashSale();
          return;
        }
        throw networkErr;
      }
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        if (res.status === 400 || res.status === 403 || res.status === 409) {
          try { localStorage.removeItem(journalKey); } catch { /* ignore */ }
        }
        if (Array.isArray(err.items)) {
          applyCart(cartRef.current.map(item => {
            const index = payload.items.findIndex(row => 'product_id' in row && row.product_id === item.id);
            const corrected = err.items[index];
            return corrected ? { ...item, price: corrected.unit_price, subtotal: Math.round(corrected.unit_price * item.qty * 100) / 100 } : item;
          }));
        }
        if (Array.isArray(err.stock_conflicts) && err.stock_conflicts.length > 0) {
          const conflictMap = new Map<string, ProductStockSnapshot>();
          for (const conflict of err.stock_conflicts as { product_id?: string; available?: number }[]) {
            if (typeof conflict.product_id === 'string' && typeof conflict.available === 'number') {
              const safeAvailable = Math.max(0, Math.floor(conflict.available));
              conflictMap.set(conflict.product_id, {
                directStock: safeAvailable,
                autoConvertStock: 0,
                maxStock: safeAvailable,
              });
            }
          }
          const { cart: reconciled } = reconcileCartWithStock(cartRef.current, conflictMap);
          applyCart(reconciled);
          void refreshProductCache(true);
        }
        const extracted = extractApiError(err, 'Data pembayaran tidak valid. Periksa nominal dan produk.');
        showToast(extracted.message, 'error');
        return;
      }
      const data = await res.json();
      const serverReceipt: WarungReceiptData = { ...data.receipt, timestamp: new Date(data.receipt.timestamp) };
      if (data.status === 'voided') { try { localStorage.removeItem(journalKey); } catch { /* Existing journal safely replays the same sale. */ } showToast('Transaksi ini sudah dibatalkan. Mulai pembayaran kembali.', 'error'); return; }

      if (data.status === 'pending') {
        setPendingQrisSale({ id: data.saleId, transaction_code: data.transaction_code,
          total_amount: serverReceipt.total, original_amount: serverReceipt.total + (serverReceipt.discount || 0),
          discount: serverReceipt.discount, payment_received: serverReceipt.payment_received,
          change_given: serverReceipt.change, split_cash_amount: serverReceipt.split_cash_amount,
          split_qris_amount: serverReceipt.split_qris_amount, items: serverReceipt.items, receipt: serverReceipt });
        return;
      }

      showToast(`Transaksi tersimpan (${data.transaction_code}).`, 'success');

      // Build receipt data and print
      const receiptData = serverReceipt;
      try { localStorage.removeItem(journalKey); } catch { /* Existing journal safely replays the same sale. */ }
      try { localStorage.setItem(receiptStorageKey, JSON.stringify(receiptData)); } catch { /* Receipt remains available in memory and on the server. */ }
      lastReceiptRef.current = receiptData;
      
      if (storeSettings.auto_print_receipt) {
        printReceipt(receiptData, effectivePrintSettings);
      } else {
        setPendingPrintReceipt({
          receipt: receiptData,
          kickDrawerOnSkip: method === 'CASH' || method === 'SPLIT',
        });
      }

      const soldItemsSnapshot = [...cart];
      applyCart([]);
      setSelectedCustomer(null);
      setRedeemLoyaltyReward(false);
      void refreshProductCache(true).then(updatedCatalog => {
        const soldIds = new Set(soldItemsSnapshot.map(i => i.id));
        const alerts = updatedCatalog.filter(p => {
          if (!soldIds.has(p.id)) return false;
          const lvl = classifyStockLevel(p.stock_qty, p.reorder_threshold);
          return lvl === 'critical' || lvl === 'approaching' || lvl === 'out';
        });
        if (alerts.length > 0) {
          const sample = alerts.slice(0, 2).map(a => `${a.name} (${a.stock_qty})`).join(', ');
          showToast(
            `Peringatan stok menipis: ${sample}${alerts.length > 2 ? ` +${alerts.length - 2} lainnya` : ''}.`,
            'warning'
          );
        }
      });
      fetchCashStatus();
    } catch {
      showToast('Koneksi bermasalah. Periksa server.', 'error');
    } finally {
      checkoutBusy.current = false;
      setPaying(false);
    }
  }, [cart, paying, showToast, discount, selectedCustomer, loyaltyProgram, redeemLoyaltyReward, pendingQrisSale, userId, tenantId, outletId, fetchCashStatus, storeSettings.auto_print_receipt, effectivePrintSettings, applyCart, reloadOfflineOutbox]);

  const handleReprint = useCallback(() => {
    if (lastReceiptRef.current) {
      printReceipt(lastReceiptRef.current, effectivePrintSettings);
    } else {
      // Mock receipt for testing thermal printer
      printReceipt({
        type: 'warung',
        transaction_code: 'TEST-PRINT-9999',
        cashier: userNameRef.current || 'System Test',
        items: [
          { name: 'TEST PRINTER THERMAL', qty: 1, unit_price: 15000, subtotal: 15000 },
          { name: 'KERTAS THERMAL OK', qty: 2, unit_price: 5000, subtotal: 10000 },
          { name: storeSettings.store_name.toUpperCase(), qty: 1, unit_price: 0, subtotal: 0 }
        ],
        total: 25000,
        payment_method: 'CASH',
        payment_received: 50000,
        change: 25000,
        timestamp: new Date(),
      }, effectivePrintSettings);
    }
  }, [effectivePrintSettings, storeSettings.store_name]);

  const handleManualKickDrawer = useCallback(() => {
    fetch('/api/cash-drawer', { method: 'POST' })
      .then(res => {
        if (res.ok) {
          showToast('Laci kasir terbuka.', 'success');
        } else {
          showToast('Gagal membuka laci', 'error');
        }
      })
      .catch(() => showToast('Gagal koneksi ke laci', 'error'));
  }, [showToast]);

  const handleF7 = useCallback(() => {
    let element: HTMLInputElement | null = null;
    if (mode === 'warung') {
      element = (document.getElementById('input-barcode-scan') || document.getElementById('main-barcode-search-input')) as HTMLInputElement | null;
    } else if (mode === 'admin') {
      element = document.getElementById('admin-product-search-input') as HTMLInputElement;
    }
    if (element) {
      element.focus();
      element.select();
    }
  }, [mode]);

  const fetchCashMovements = useCallback(async () => {
    try {
      const res = await fetch('/api/cashier-sessions/cash-movements', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        setCashMovements(Array.isArray(data.items) ? data.items : []);
      }
    } catch {
      // non-blocking
    }
  }, []);

  const handleCloseKasDetail = useCallback(() => {
    setShowKasDetail(false);
    setCashMoveError('');
  }, []);

  const handleSubmitCashMovement = useCallback(async (e: React.FormEvent) => {
    e.preventDefault();
    if (cashMoveBusy) return;
    const amt = Number(cashMoveAmountRaw.replace(/[^0-9]/g, ''));
    if (!Number.isFinite(amt) || amt <= 0) {
      setCashMoveError('Masukkan nominal kas lebih besar dari Rp 0.');
      return;
    }
    if (cashMoveReason.trim().length < 3) {
      setCashMoveError('Alasan mutasi kas minimal 3 karakter.');
      return;
    }
    setCashMoveBusy(true);
    setCashMoveError('');
    try {
      const res = await fetch('/api/cashier-sessions/cash-movements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          movement_type: cashMoveType,
          amount: amt,
          reason: cashMoveReason.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setCashMoveError(extractApiError(data, 'Gagal mencatat mutasi kas laci.').message);
        return;
      }
      setCashMoveAmountRaw('');
      setCashMoveReason('');
      showToast(
        cashMoveType === 'cash_in' ? 'Kas masuk laci berhasil dicatat.' : 'Kas keluar laci berhasil dicatat.',
        'success'
      );
      await Promise.all([fetchCashStatus(), fetchCashMovements()]);
    } catch {
      setCashMoveError('Koneksi bermasalah saat menyimpan mutasi kas.');
    } finally {
      setCashMoveBusy(false);
    }
  }, [cashMoveBusy, cashMoveAmountRaw, cashMoveReason, cashMoveType, showToast, fetchCashStatus, fetchCashMovements]);

  const handleEscape = useCallback(() => {
    if (
      typeof document !== 'undefined' &&
      document.querySelector('[data-header-menu-open="true"], :popover-open:not(.toast-region)')
    ) {
      window.dispatchEvent(new CustomEvent('pos-close-header-menus'));
      return;
    }
    if (isCalculatorOpen) {
      setIsCalculatorOpen(false);
      return;
    }
    if (isShortcutsOpen) {
      setIsShortcutsOpen(false);
      return;
    }
    if (isAiOpen) {
      setIsAiOpen(false);
      return;
    }
    if (
      typeof document !== 'undefined' &&
      document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')
    ) {
      return;
    }
    applyCart([]);
  }, [isCalculatorOpen, isShortcutsOpen, isAiOpen, applyCart]);

  useGlobalHotkeys({
    onF1:     handleF1,
    onF2:     handleF2,
    onF4:     () => {
      if (!cashStatus) return;
      setShowKasDetail(prev => {
        const next = !prev;
        if (next) {
          void fetchCashStatus();
          void fetchCashMovements();
        }
        return next;
      });
    },
    onAltC:   () => setIsCalculatorOpen(prev => !prev),
    onF6:     () => { if (userRole === 'owner') setIsAiOpen(prev => !prev); },
    onF7:     handleF7,
    onF8:     () => setIsShortcutsOpen(prev => !prev),
    onF9:     () => window.dispatchEvent(new CustomEvent('hotkey-focus-payment')),
    onF10:    handleReprint,
    onScan:   mode === 'warung' ? handleScan : mode === 'admin' ? handleAdminScan : undefined,
    onEscape: handleEscape,
    onAlt1:   () => window.dispatchEvent(new CustomEvent('hotkey-pay-cash')),
    onAlt2:   () => window.dispatchEvent(new CustomEvent('hotkey-pay-qris')),
    onAlt3:   () => window.dispatchEvent(new CustomEvent('hotkey-pay-split')),
    onAlt4:   () => window.dispatchEvent(new CustomEvent('hotkey-pay-transfer')),
    onAltA:   () => window.dispatchEvent(new CustomEvent('hotkey-pay-exact-cash')),
    onAltN:   () => window.dispatchEvent(new CustomEvent('hotkey-add-non-barcode')),
    onAltP:   () => window.dispatchEvent(new CustomEvent('hotkey-trigger-pay')),
    onAsterisk: handleManualKickDrawer,
  });

  const cartSubtotal = cart.reduce((s, i) => s + i.subtotal, 0);
  const netBeforeLoyaltyReward = Math.max(0, cartSubtotal - discount);
  const loyaltyPreview = useMemo(() => {
    if (!selectedCustomer) return null;
    return computeLoyaltySaleEffect({
      program: loyaltyProgram,
      currentBalance: selectedCustomer.stamp_balance,
      netBeforeReward: netBeforeLoyaltyReward,
      redeemRequested: redeemLoyaltyReward,
    });
  }, [selectedCustomer, loyaltyProgram, netBeforeLoyaltyReward, redeemLoyaltyReward]);
  const loyaltyRewardDiscount = loyaltyPreview?.rewardDiscount ?? 0;
  const grandTotal = Math.max(0, netBeforeLoyaltyReward - loyaltyRewardDiscount);

  return (
    <AppShell
      mode={mode}
      onModeChange={handleModeChange}
      userRole={userRole}
      onReprint={handleReprint}
      activeSession={activeSession}
      onCloseSession={() => {
        setLogoutAfterShiftClose(false);
        setShowCloseSessionModal(true);
      }}
      onCloseSessionForLogout={handleCloseSessionForLogout}
      isAiOpen={isAiOpen}
      onToggleAi={() => setIsAiOpen(prev => !prev)}
      isShortcutsOpen={isShortcutsOpen}
      onToggleShortcuts={() => setIsShortcutsOpen(prev => !prev)}
      isCalculatorOpen={isCalculatorOpen}
      onToggleCalculator={() => setIsCalculatorOpen(prev => !prev)}
      onOpenShiftHistory={() => setIsShiftHistoryOpen(true)}
      onCancel={() => applyCart([])}
      onRefreshData={
        mode === 'warung'
          ? () => void handleSoftRefreshKasir()
          : mode === 'admin'
            ? handleSoftRefreshAdmin
            : undefined
      }
      refreshingData={refreshingKasir}
      outlets={outlets}
      activeOutletId={outletId}
      switchingOutlet={switchingOutlet}
      onSwitchOutlet={id => void handleSwitchOutlet(id)}
    >
      {/* Warning Alert Banner & Onboarding */}
      <div className="flex-1 flex flex-col gap-3 overflow-hidden h-full">
        {userRole === 'owner' && mode === 'warung' && (
          <OnboardingChecklist
            settings={storeSettings}
            hasProducts={hasCatalogProducts}
            hasActiveSession={Boolean(activeSession)}
            onOpenStoreSettings={() => {
              setAdminInitialTab('settings');
              handleModeChange('admin');
            }}
            onOpenProducts={() => {
              setAdminInitialTab('products');
              handleModeChange('admin');
            }}
            onDismiss={() => {
              void updateSettings({ onboarding_dismissed: true });
            }}
          />
        )}

        {mode === 'warung' && (isOffline || offlineOutbox.length > 0) && (
          <div
            id="offline-outbox-banner"
            role="status"
            className={`px-3.5 py-2 rounded-xl border flex flex-wrap items-center justify-between gap-2 text-xs shrink-0 ${
              offlineOutbox.some(e => e.status === 'conflict')
                ? 'bg-error-container/70 text-on-error-container border-error/30'
                : 'bg-warning-container/70 text-on-warning-container border-warning/30'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <CloudOff size={15} className="shrink-0" aria-hidden="true" />
              <span className="font-medium leading-snug">
                {isOffline
                  ? `Mode offline aktif.${offlineOutbox.length > 0 ? ` ${offlineOutbox.length} transaksi tunai menunggu sinkronisasi.` : ' Transaksi Tunai akan disimpan lokal.'}`
                  : offlineOutbox.some(e => e.status === 'conflict')
                  ? `${offlineOutbox.filter(e => e.status === 'conflict').length} transaksi offline perlu penyelesaian konflik.`
                  : `${offlineOutbox.length} transaksi offline menunggu sinkronisasi ke server.`}
              </span>
            </div>
            {offlineOutbox.length > 0 && (
              <div className="flex items-center gap-1.5 shrink-0">
                {!isOffline && offlineOutbox.some(e => e.status === 'queued') && (
                  <button
                    type="button"
                    disabled={syncingOutbox}
                    onClick={() => void syncOfflineOutbox({ notifyEmpty: true })}
                    className="px-2.5 py-1 rounded-lg bg-surface-container-lowest/90 hover:bg-surface-container-lowest text-on-surface border border-outline-variant text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw size={12} className={syncingOutbox ? 'animate-spin' : ''} aria-hidden="true" />
                    <span>Sinkronkan</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowOutboxModal(true)}
                  className="px-2.5 py-1 rounded-lg bg-surface-container-lowest/90 hover:bg-surface-container-lowest text-on-surface border border-outline-variant text-xs font-semibold cursor-pointer"
                >
                  Lihat Antrean ({offlineOutbox.length})
                </button>
              </div>
            )}
          </div>
        )}

        {cashStatus && cashStatus.status !== 'healthy' && cashStatus.alerts.length > 0 && !cashAlertDismissed && (
          <div className="pos-operational-notice" role="status">
            <AlertTriangle size={17} aria-hidden="true" />
            <span>
              <strong>Saldo kas laci perlu diperiksa.</strong>{' '}
              {cashStatus.alerts.length} pemberitahuan.
            </span>
            <button type="button" className="notice-detail" onClick={async () => { await Promise.all([fetchCashStatus(), fetchCashMovements()]); setShowKasDetail(true); }}>Lihat rincian</button>
            <button type="button" className="notice-close" onClick={() => setCashAlertDismissed(true)} aria-label="Tutup pemberitahuan saldo"><X size={16} /></button>
          </div>
        )}

        {/* Kas Detail Modal */}
        <ModalDialog
          id="kas-detail-dialog"
          open={Boolean(showKasDetail && cashStatus)}
          onClose={handleCloseKasDetail}
          title="Detail Status Kas"
          icon={<Banknote size={18} aria-hidden="true" />}
          maxWidth="28rem"
          footer={
            <button
              type="button"
              onClick={handleCloseKasDetail}
              className="w-full py-2.5 rounded-lg bg-primary hover:bg-primary-hover text-on-primary font-semibold text-sm cursor-pointer transition-colors"
            >
              Tutup
            </button>
          }
        >
          {cashStatus && (
            <div className="flex flex-col gap-3.5">
              <div className="flex flex-col gap-1.5 p-3 bg-surface-container-high rounded-xl text-xs">
                <div className="flex justify-between items-center text-sm pb-1.5 border-b border-outline-variant/60">
                  <span className="text-on-surface-variant font-medium">Kas Fisik Seharusnya</span>
                  <span className="font-mono font-bold text-on-surface tabular-nums">Rp {(cashStatus.current_cash ?? 0).toLocaleString('id-ID')}</span>
                </div>
                {cashStatus.starting_cash !== undefined && (
                  <>
                    <div className="flex justify-between items-center">
                      <span className="text-on-surface-variant">Modal awal</span>
                      <span className="font-mono tabular-nums text-on-surface">Rp {(cashStatus.starting_cash ?? 0).toLocaleString('id-ID')}</span>
                    </div>
                    <div className="flex justify-between items-center">
                      <span className="text-on-surface-variant">Penjualan tunai</span>
                      <span className="font-mono tabular-nums text-success">+ Rp {(cashStatus.cash_sales ?? 0).toLocaleString('id-ID')}</span>
                    </div>
                    {(cashStatus.qris_cash_change ?? 0) > 0 && (
                      <div className="flex justify-between items-center">
                        <span className="text-on-surface-variant">Kembalian tunai QRIS</span>
                        <span className="font-mono tabular-nums text-error">- Rp {(cashStatus.qris_cash_change ?? 0).toLocaleString('id-ID')}</span>
                      </div>
                    )}
                    <div className="flex justify-between items-center">
                      <span className="text-on-surface-variant">Kas masuk laci</span>
                      <span className="font-mono tabular-nums text-success">+ Rp {(cashStatus.total_cash_in ?? 0).toLocaleString('id-ID')}</span>
                    </div>
                    <div className="flex justify-between items-center">
                      <span className="text-on-surface-variant">Kas keluar laci</span>
                      <span className="font-mono tabular-nums text-error">- Rp {(cashStatus.total_cash_out ?? 0).toLocaleString('id-ID')}</span>
                    </div>
                    {(cashStatus.total_cash_opex ?? 0) > 0 && (
                      <div className="flex justify-between items-center">
                        <span className="text-on-surface-variant">OPEX tunai laci</span>
                        <span className="font-mono tabular-nums text-error">- Rp {(cashStatus.total_cash_opex ?? 0).toLocaleString('id-ID')}</span>
                      </div>
                    )}
                  </>
                )}
              </div>

              <form id="drawer-cash-movement-form" onSubmit={handleSubmitCashMovement} className="flex flex-col gap-2.5 p-3 rounded-xl border border-outline-variant bg-surface-dim">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-on-surface">Catat Kas Masuk / Keluar</span>
                  <div className="flex bg-surface-container-high p-0.5 rounded-lg border border-outline-variant text-[0.6875rem]">
                    <button
                      type="button"
                      onClick={() => setCashMoveType('cash_in')}
                      className={`px-2 py-1 rounded-md cursor-pointer ${cashMoveType === 'cash_in' ? 'bg-success-container text-on-success-container font-semibold' : 'text-on-surface-variant'}`}
                    >
                      Kas Masuk
                    </button>
                    <button
                      type="button"
                      onClick={() => setCashMoveType('cash_out')}
                      className={`px-2 py-1 rounded-md cursor-pointer ${cashMoveType === 'cash_out' ? 'bg-error-container text-on-error-container font-semibold' : 'text-on-surface-variant'}`}
                    >
                      Kas Keluar
                    </button>
                  </div>
                </div>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs text-on-surface-variant pointer-events-none">Rp</span>
                  <input
                    id="input-cash-movement-amount"
                    type="text"
                    inputMode="numeric"
                    placeholder="Nominal (contoh: 50.000)"
                    value={cashMoveAmountRaw ? Number(cashMoveAmountRaw).toLocaleString('id-ID') : ''}
                    onChange={e => setCashMoveAmountRaw(e.target.value.replace(/[^0-9]/g, ''))}
                    className="w-full bg-surface-container-lowest border border-outline-variant rounded-lg pl-9 pr-3 py-2 text-xs font-mono font-semibold text-on-surface focus:border-primary outline-none"
                    disabled={cashMoveBusy}
                  />
                </div>
                <input
                  id="input-cash-movement-reason"
                  type="text"
                  maxLength={200}
                  placeholder={cashMoveType === 'cash_in' ? 'Alasan (misal: tambah uang kembalian)' : 'Alasan (misal: setor kas siang / beli kantong plastik)'}
                  value={cashMoveReason}
                  onChange={e => setCashMoveReason(e.target.value)}
                  className="w-full bg-surface-container-lowest border border-outline-variant rounded-lg px-3 py-2 text-xs text-on-surface focus:border-primary outline-none"
                  disabled={cashMoveBusy}
                />
                {cashMoveError && (
                  <p role="alert" className="text-xs font-medium text-error">{cashMoveError}</p>
                )}
                <button
                  id="btn-submit-cash-movement"
                  type="submit"
                  disabled={cashMoveBusy}
                  className="w-full py-2 rounded-lg bg-surface-container-highest hover:bg-primary hover:text-on-primary border border-outline-variant text-on-surface text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                >
                  {cashMoveBusy ? 'Menyimpan...' : cashMoveType === 'cash_in' ? 'Simpan Kas Masuk' : 'Simpan Kas Keluar'}
                </button>
              </form>

              {cashMovements.length > 0 && (
                <div className="flex flex-col gap-1.5">
                  <p className="text-[0.6875rem] font-semibold text-on-surface-variant">Riwayat Mutasi Kas Shift Ini</p>
                  <div className="max-h-36 overflow-y-auto divide-y divide-outline-variant/40 border border-outline-variant rounded-lg bg-surface-dim text-xs">
                    {cashMovements.map(m => (
                      <div key={m.id} className="flex items-center justify-between gap-2 px-2.5 py-1.5">
                        <div className="min-w-0 flex-1">
                          <div className="text-on-surface truncate" title={m.reason}>{m.reason}</div>
                          <div className="text-[0.625rem] text-on-surface-variant font-mono flex items-center gap-1 min-w-0">
                            <span className="shrink-0">
                              {new Date(m.created_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })} ·
                            </span>
                            <span className="truncate" title={m.created_by_name}>{m.created_by_name}</span>
                          </div>
                        </div>
                        <span className={`font-mono font-semibold tabular-nums shrink-0 ${m.movement_type === 'cash_in' ? 'text-success' : 'text-error'}`}>
                          {m.movement_type === 'cash_in' ? '+' : '-'} Rp {Number(m.amount).toLocaleString('id-ID')}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {cashStatus.alerts.length > 0 && (
                <div className="rounded-xl p-3 bg-error-container text-on-error-container border border-error/25">
                  {cashStatus.alerts.map((a, i) => <p key={i} className="text-xs font-semibold leading-snug mb-1 last:mb-0">{a}</p>)}
                </div>
              )}
              {cashStatus.recommendations.length > 0 && (
                <div className="bg-surface-container-highest rounded-xl p-3">
                  <p className="text-xs font-semibold text-on-surface-variant mb-1">Rekomendasi</p>
                  {cashStatus.recommendations.map((r, i) => <p key={i} className="text-xs text-on-surface leading-snug">• {r}</p>)}
                </div>
              )}
            </div>
          )}
        </ModalDialog>

        <div className="pos-workspace-split flex-1 flex flex-col md:flex-row gap-3.5 overflow-hidden relative min-w-0">
          {userRole === 'warehouse' || mode === 'warehouse' ? (
            <WarehouseStockView
              outletName={outlets.find(o => o.id === outletId)?.name || storeSettings.store_name}
              scannedBarcode={scannedBarcode}
            />
          ) : mode === 'warung' ? (
        <>
          <CartTable
            items={cart}
            heldCarts={heldCarts}
            onHoldCart={handleHoldCurrentCart}
            onRestoreHeldCart={handleRestoreHeldCart}
            onDeleteHeldCart={handleDeleteHeldCart}
            onScan={handleScan}
            onDecrementProduct={handleDecrementProductById}
            onAddCatalogItemWithQty={handleAddCatalogItemWithQty}
            onRemove={handleRemove}
            onBulkRemove={handleBulkRemove}
            onChangeQty={handleChangeQty}
            onAddManualItem={handleAddManualItem}
            onOpenCatalog={userRole === 'owner' ? () => {
              setAdminInitialTab('products');
              handleModeChange('admin');
            } : undefined}
          />

          {/* Desktop/Tablet Split Payment Panel */}
          <div className="pos-desktop-only pos-payment-desktop-slot">
            <PaymentPanel
              warungTotal={cartSubtotal}
              discount={discount}
              onDiscountChange={setDiscount}
              grandTotal={grandTotal}
              onPay={handleCheckout}
              paying={paying}
              isOffline={isOffline}
              activeDiscounts={activeDiscounts}
              loyaltyProgram={loyaltyProgram}
              selectedCustomer={selectedCustomer}
              onSelectCustomer={setSelectedCustomer}
              redeemLoyaltyReward={redeemLoyaltyReward}
              onRedeemLoyaltyRewardChange={setRedeemLoyaltyReward}
              loyaltyRewardDiscount={loyaltyRewardDiscount}
              onToast={showToast}
            />
          </div>

          {/* Compact Payment Panel Drawer */}
          {isPaymentDrawerOpen && (
            <PaymentPanel
              warungTotal={cartSubtotal}
              discount={discount}
              onDiscountChange={setDiscount}
              grandTotal={grandTotal}
              onPay={(method, received, splitCash, splitQris) => {
                setIsPaymentDrawerOpen(false);
                handleCheckout(method, received, splitCash, splitQris);
              }}
              paying={paying}
              isOffline={isOffline}
              activeDiscounts={activeDiscounts}
              loyaltyProgram={loyaltyProgram}
              selectedCustomer={selectedCustomer}
              onSelectCustomer={setSelectedCustomer}
              redeemLoyaltyReward={redeemLoyaltyReward}
              onRedeemLoyaltyRewardChange={setRedeemLoyaltyReward}
              loyaltyRewardDiscount={loyaltyRewardDiscount}
              onToast={showToast}
              isMobileDrawer
              onCloseMobileDrawer={() => setIsPaymentDrawerOpen(false)}
            />
          )}

          {/* Compact Sticky Checkout Action Bar (Safe-Area & Virtual Keyboard Aware) */}
          {mode === 'warung' && cart.length > 0 && (
            <div className="pos-compact-only pos-mobile-checkout-bar fixed left-0 right-0 z-30 py-2.5 bg-surface-container-lowest border-t border-outline-variant flex items-center justify-between gap-3">
              <div className="flex flex-col min-w-0">
                <span className="text-xs font-medium text-on-surface-variant">
                  {cart.reduce((s, i) => s + i.qty, 0)} item di keranjang
                </span>
                <span className="font-mono font-bold text-base text-on-surface whitespace-nowrap shrink-0 tabular-nums">
                  Rp {grandTotal.toLocaleString('id-ID')}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setIsPaymentDrawerOpen(true)}
                className="bg-primary hover:bg-primary-hover text-on-primary font-semibold text-sm px-5 py-2.5 rounded-lg transition-colors flex items-center gap-2 cursor-pointer shrink-0"
              >
                <span>Bayar Sekarang</span>
                <Banknote size={17} aria-hidden="true" />
              </button>
            </div>
          )}
        </>

      ) : (
        <AdminWorkspace
          onToast={showToast}
          scannedBarcode={scannedBarcode}
          initialTab={adminInitialTab}
          tenantId={tenantId}
          outletId={outletId}
          onSwitchOutlet={id => void handleSwitchOutlet(id)}
          onOutletsChanged={() => void refreshOutlets()}
          refreshSignal={adminRefreshSignal}
        />
      )}
        </div>

      </div>

      {pendingQrisSale && (
        <QrisPaymentModal
          sale={pendingQrisSale}
          onSuccess={() => {
            showToast('Pembayaran QRIS diterima.', 'success');
            
            const isSplit = pendingQrisSale.split_qris_amount !== undefined && pendingQrisSale.split_qris_amount > 0;
            const receiptData: WarungReceiptData = {
              ...(pendingQrisSale.receipt ?? {}),
              type:             'warung',
              transaction_code: pendingQrisSale.transaction_code,
              cashier:          userNameRef.current,
              items:            pendingQrisSale.items,
              total:            pendingQrisSale.total_amount,
              discount:         pendingQrisSale.discount,
              payment_method:   isSplit ? 'SPLIT' : 'QRIS',
              payment_received: pendingQrisSale.payment_received ?? pendingQrisSale.total_amount,
              split_cash_amount: pendingQrisSale.split_cash_amount,
              split_qris_amount: pendingQrisSale.split_qris_amount,
              change:           pendingQrisSale.change_given || 0,
              timestamp:        new Date(),
            };
            lastReceiptRef.current = receiptData;
            const qrisScope = { tenantId, outletId, userId };
            try { localStorage.removeItem(buildPosStorageKey('pos-checkout', qrisScope)); } catch { /* Existing journal safely replays the same sale. */ }
            try { localStorage.setItem(buildPosStorageKey('pos-receipt', qrisScope), JSON.stringify(receiptData)); } catch { /* Receipt remains available in memory and on the server. */ }
            if (storeSettings.auto_print_receipt) {
              printReceipt(receiptData, effectivePrintSettings);
            } else {
              setPendingPrintReceipt({
                receipt: receiptData,
                kickDrawerOnSkip: isSplit,
              });
            }

            applyCart([]);
            setSelectedCustomer(null);
            setRedeemLoyaltyReward(false);
            setPendingQrisSale(null);
            void refreshProductCache(true);
            fetchCashStatus();
          }}
          onCancel={(msg) => {
            try { localStorage.removeItem(buildPosStorageKey('pos-checkout', { tenantId, outletId, userId })); } catch { /* Existing journal safely replays the same sale. */ }
            if (msg) showToast(msg, 'error');
            setPendingQrisSale(null);
          }}
          showToast={showToast}
        />
      )}

      {/* Session Opening Modal — strictly scoped to Kasir mode (never blocks Admin data viewing or Warehouse) */}
      {mode === 'warung' &&
        (userRole === 'owner' || userRole === 'cashier') &&
        !checkingSession &&
        !activeSession && (
        <CashSessionModal
          mode="open"
          onSuccess={(session) => {
            setLogoutAfterShiftClose(false);
            setActiveSession(session);
            fetchCashStatus();
          }}
          onLogout={handleLogoutFromSessionModal}
          onSwitchToAdmin={
            userRole === 'owner'
              ? () => handleModeChange('admin')
              : undefined
          }
        />
      )}

      {/* Session Closing Modal */}
      {showCloseSessionModal && (
        <CashSessionModal
          mode="close"
          logoutIntent={logoutAfterShiftClose}
          onLogout={handleLogoutFromSessionModal}
          onSuccess={() => {
            setLogoutAfterShiftClose(false);
            setActiveSession(null);
            setShowCloseSessionModal(false);
            setCashStatus(null);
          }}
          onClose={() => {
            setLogoutAfterShiftClose(false);
            setShowCloseSessionModal(false);
          }}
        />
      )}

      <AIAssistant userRole={userRole} isOpen={isAiOpen} onClose={() => setIsAiOpen(false)} />

      <KeyboardShortcutsModal isOpen={isShortcutsOpen} onClose={() => setIsShortcutsOpen(false)} />

      <CalculatorModal isOpen={isCalculatorOpen} onClose={() => setIsCalculatorOpen(false)} />

      <ShiftSalesModal
        open={isShiftHistoryOpen}
        onClose={() => setIsShiftHistoryOpen(false)}
        onToast={showToast}
        tenantId={tenantId}
        outletId={outletId}
        userRole={userRole}
        onSaleVoided={() => {
          void refreshProductCache(true);
          void fetchCashStatus();
        }}
      />

      {/* Quick Add Product Modal — triggered when barcode scan returns 404 */}
      {quickAddBarcode && (
        <QuickAddProductModal
          barcode={quickAddBarcode}
          onSaved={handleQuickAddSaved}
          onClose={() => setQuickAddBarcode(null)}
        />
      )}

      {/* Proactive Expiry Alert Popup — shown once per session when expiring/expired items exist */}
      <ExpiryAlertModal
        open={showExpiryModal && expiringItems.length > 0}
        items={expiringItems}
        isOwner={userRole === 'owner'}
        onClose={() => setShowExpiryModal(false)}
        onDismissForToday={() => {
          try {
            localStorage.setItem(buildExpiryDismissKey(tenantId, outletId), jakartaDate());
          } catch {
            // ignore storage errors
          }
          setShowExpiryModal(false);
          showToast('Pengingat kedaluwarsa disembunyikan sampai besok.', 'info');
        }}
        onManageProducts={
          userRole === 'owner'
            ? () => {
                setAdminInitialTab('products');
                handleModeChange('admin');
              }
            : undefined
        }
      />

      {/* Proactive Low-Stock Alert Popup (Owner only; Warehouse manages inside WarehouseStockView) */}
      <LowStockAlertModal
        open={showLowStockModal && !showExpiryModal && lowStockAlertItems.length > 0}
        items={lowStockAlertItems}
        isOwner={userRole === 'owner'}
        onClose={() => setShowLowStockModal(false)}
        onDismissForToday={() => {
          try {
            localStorage.setItem(buildLowStockDismissKey(tenantId, outletId), jakartaDate());
          } catch {
            // ignore storage errors
          }
          setShowLowStockModal(false);
          showToast('Pengingat stok menipis disembunyikan sampai besok.', 'info');
        }}
        onManageProcurement={
          userRole === 'owner'
            ? () => {
                setAdminInitialTab('procurement');
                handleModeChange('admin');
              }
            : undefined
        }
      />

      {/* Offline Cash Outbox & Conflict Resolution Modal */}
      <ModalDialog
        id="offline-outbox-dialog"
        open={showOutboxModal}
        onClose={() => setShowOutboxModal(false)}
        title={`Antrean Transaksi Offline (${offlineOutbox.length})`}
        subtitle="Transaksi tunai yang dicatat saat perangkat offline. Sinkronisasi berjalan otomatis saat koneksi pulih."
        icon={<CloudOff size={18} aria-hidden="true" />}
        maxWidth="36rem"
        footer={
          <>
            {!isOffline && offlineOutbox.some(e => e.status === 'queued') && (
              <button
                type="button"
                disabled={syncingOutbox}
                onClick={() => void syncOfflineOutbox({ notifyEmpty: true })}
                className="px-4 py-2 rounded-lg bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw size={13} className={syncingOutbox ? 'animate-spin' : ''} aria-hidden="true" />
                <span>Sinkronkan Semua</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowOutboxModal(false)}
              className="px-4 py-2 rounded-lg bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-on-surface text-xs font-semibold cursor-pointer"
            >
              Tutup
            </button>
          </>
        }
      >
        {offlineOutbox.length === 0 ? (
          <p className="text-sm text-on-surface-variant text-center py-6">
            Seluruh transaksi offline telah tersinkronkan ke server.
          </p>
        ) : (
          <div className="flex flex-col gap-3">
            {offlineOutbox.map(entry => {
              const isConflict = entry.status === 'conflict';
              return (
                <div
                  key={entry.checkout_key}
                  className={`p-3.5 rounded-xl border flex flex-col gap-2 ${
                    isConflict
                      ? 'bg-error-container/30 border-error/30'
                      : 'bg-surface-dim border-outline-variant'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-xs font-bold text-on-surface">
                          {entry.offline_receipt_code}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[0.625rem] font-semibold border ${
                            isConflict
                              ? 'bg-error-container text-on-error-container border-error/30'
                              : 'bg-warning-container text-on-warning-container border-warning/30'
                          }`}
                        >
                          {isConflict ? 'Konflik Stok / Harga' : 'Menunggu Sinkron'}
                        </span>
                      </div>
                      <p
                        className="text-[0.6875rem] text-on-surface-variant mt-0.5 line-clamp-2 break-words"
                        title={entry.receipt_snapshot.items.map(i => `${i.name} (${i.qty}x)`).join(', ')}
                      >
                        {entry.receipt_snapshot.items.map(i => `${i.name} (${i.qty}x)`).join(', ')}
                      </p>
                    </div>
                    <span className="font-mono text-xs font-bold text-on-surface tabular-nums shrink-0">
                      Rp {entry.receipt_snapshot.total.toLocaleString('id-ID')}
                    </span>
                  </div>

                  {entry.last_error && (
                    <p role="alert" className="text-xs text-error font-medium">
                      {entry.last_error}
                    </p>
                  )}

                  <div className="flex items-center justify-end gap-2 pt-1">
                    {!isOffline && (
                      <button
                        type="button"
                        disabled={syncingOutbox}
                        onClick={() => void handleRetryConflictEntry(entry.checkout_key)}
                        className="px-3 py-1.5 rounded-lg bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-xs font-semibold text-on-surface inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw size={12} aria-hidden="true" />
                        <span>Coba Sinkron Ulang</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleDiscardOutboxEntry(entry.checkout_key)}
                      className="px-3 py-1.5 rounded-lg bg-error-container/60 hover:bg-error-container text-on-error-container border border-error/25 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 size={12} aria-hidden="true" />
                      <span>Hapus dari Antrean</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </ModalDialog>

      {/* Post-Checkout Receipt Print & 1-Click WhatsApp Digital Receipt Modal */}
      <ModalDialog
        id="print-receipt-confirm-dialog"
        open={Boolean(pendingPrintReceipt)}
        onClose={() => {
          if (pendingPrintReceipt?.kickDrawerOnSkip) {
            fetch('/api/cash-drawer', { method: 'POST' }).catch(() => {});
          }
          setPendingPrintReceipt(null);
        }}
        title="Transaksi Selesai — Struk Belanja"
        subtitle={
          pendingPrintReceipt
            ? `${pendingPrintReceipt.receipt.transaction_code} · Total Rp ${pendingPrintReceipt.receipt.total.toLocaleString('id-ID')}`
            : undefined
        }
        icon={<Printer size={18} aria-hidden="true" />}
        maxWidth="32rem"
        footer={
          <>
            <button
              type="button"
              onClick={() => {
                if (pendingPrintReceipt?.kickDrawerOnSkip) {
                  fetch('/api/cash-drawer', { method: 'POST' }).catch(() => {});
                }
                setPendingPrintReceipt(null);
              }}
              className="px-4 py-2 rounded-lg bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-on-surface text-xs font-semibold cursor-pointer"
            >
              Lewati
            </button>
            <button
              type="button"
              onClick={() => {
                if (pendingPrintReceipt) {
                  printReceipt(pendingPrintReceipt.receipt, effectivePrintSettings);
                }
                setPendingPrintReceipt(null);
              }}
              className="px-4 py-2 rounded-lg bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Printer size={14} aria-hidden="true" />
              <span>Cetak Struk</span>
            </button>
          </>
        }
      >
        {pendingPrintReceipt && (
          <div className="flex flex-col gap-3">
            {typeof pendingPrintReceipt.receipt.loyalty_stamp_balance === 'number' &&
              typeof pendingPrintReceipt.receipt.loyalty_stamps_target === 'number' && (
                <div className="rounded-lg border border-success/30 bg-success-container/40 px-3 py-2 text-xs flex items-center justify-between gap-2">
                  <span
                    className="font-medium text-on-surface min-w-0 truncate"
                    title={`Stempel ${pendingPrintReceipt.receipt.customer_name || 'Member'}`}
                  >
                    Stempel {pendingPrintReceipt.receipt.customer_name || 'Member'}
                  </span>
                  <span className="font-mono font-bold text-success tabular-nums">
                    {pendingPrintReceipt.receipt.loyalty_stamp_balance}/
                    {pendingPrintReceipt.receipt.loyalty_stamps_target} stempel
                  </span>
                </div>
              )}

            <WhatsAppReceiptActions
              key={pendingPrintReceipt.receipt.transaction_code}
              receipt={pendingPrintReceipt.receipt}
              store={storeSettings}
              onToast={showToast}
            />

            <p className="text-[0.6875rem] text-on-surface-variant">
              Anda dapat mengaktifkan cetak struk otomatis di Pengaturan Toko, atau mengirim ulang lewat Riwayat Shift (F10).
            </p>
          </div>
        )}
      </ModalDialog>
    </AppShell>
  );
}
