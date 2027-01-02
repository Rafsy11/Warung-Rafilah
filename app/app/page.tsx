"use client";

import { useDeferredEffect } from '@/lib/useDeferredEffect';
import type { CashSession, Discount, OutletSummary } from '@/types/api';
import React, { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import AppShell from '@/components/layout/AppShell';
import { Banknote, AlertTriangle, X, CloudOff, RefreshCw, Trash2, Printer, Minus, Plus, ShoppingCart, Loader2 } from 'lucide-react';

import dynamic from 'next/dynamic';
import CartTable from '@/components/pos/CartTable';
import CartQtyInput from '@/components/pos/CartQtyInput';
import CatalogPosView from '@/components/pos/CatalogPosView';
import PaymentPanel, { type PaymentMethod } from '@/components/pos/PaymentPanel';
import { computeGlobalDiscountAmount, selectBestGlobalDiscount } from '@/lib/pos/discounts';
import { useGlobalHotkeys } from '@/lib/keyboard/useGlobalHotkeys';
import { calculateOrderTax } from '@/lib/pos/tax';
import { extractHttpResponseError } from '@/lib/api/client';
import {
  openCashDrawerIfSupported,
  printReceipt,
  type WarungReceiptData,
} from '@/lib/print/receipt';
import {
  DEFAULT_DEVICE_PREFERENCES,
  DEVICE_PREFS_CHANGED_EVENT,
  readDevicePreferences,
  resolveEffectivePosLayout,
  resolveEffectivePrintSettings,
  writeDevicePreferences,
  type DevicePrintPreferences,
} from '@/lib/device/device-preferences';
import type { PosLayoutMode } from '@/lib/store-settings-types';
import { useDeviceEnvironment } from '@/hooks/useDeviceEnvironment';
import { useScreenWakeLock } from '@/hooks/useScreenWakeLock';
import type { CartItem } from '@/types/pos';
import { type PosMode, isAgentModeRequested, sanitizePosMode } from '@/lib/pos/mode';
import { isManagementRole, isOwnerRole } from '@/lib/roles';
import {
  addScannedProductToCart,
  computeEffectiveStock,
  reconcileCartWithStock,
  resolveProductStock,
  updateCartQuantity,
  type PricingTier,
  type ProductStockSnapshot,
} from '@/lib/pos/cart-stock';
import {
  clearProductCache,
  getAllCachedProducts,
  getProductByBarcodeLocal,
  refreshProductCache,
  setDesktopDiscountsSnapshot,
  setDesktopScopeContext,
  setDesktopStoreSettingsSnapshot,
  setProductCacheScope,
  subscribeProductCache,
} from '@/lib/cache/product-cache';
import {
  buildOfflineScopeKey,
  describeOutboxConflictCode,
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
  checkServerHealthNative,
  isTauriDesktop,
  listenTauriEvent,
  offlineCheckoutCash,
  offlineStageCartHandoff,
  offlineSyncExchangeGrant,
  offlineSyncNow,
  openOfflinePos,
  type OfflineCartHandoffPayload,
  type ServerHealthEventPayload,
} from '@/lib/desktop/tauri-bridge';
import {
  ServerReachabilityTracker,
  WEB_HEALTH_POLL_INTERVAL_MS,
  isTransportFailureError,
  probeServerHealth,
} from '@/lib/network/server-reachability';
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
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import WhatsAppReceiptActions from '@/components/pos/WhatsAppReceiptActions';
import {
  DEFAULT_LOYALTY_PROGRAM,
  LOYALTY_SETTINGS_EVENT,
  LOYALTY_SETTINGS_STORAGE_KEY,
  computeLoyaltySaleEffect,
  type LoyaltyCustomerRecord,
  type LoyaltyProgramConfig,
} from '@/lib/loyalty/whatsapp-receipt';
import {
  computeMemberBenefitsEffect,
  type MemberBenefitRecord,
} from '@/lib/loyalty/benefits';
import { sanitizeNumericFieldInput } from '@/lib/pos/product-input-validation';
import { MEMBER_BENEFITS_EVENT } from '@/components/pos/admin/LoyaltyMembersTab';
import { useToast } from '@/components/ui/ToastProvider';
import { useStoreSettings } from '@/components/providers/StoreSettingsProvider';
import OnboardingChecklist from '@/components/pos/OnboardingChecklist';
import type { ExpiringProductItem } from '@/components/pos/ExpiryAlertModal';
import type { LowStockAlertItem } from '@/components/pos/LowStockAlertModal';
import { classifyStockLevel } from '@/lib/pos/stock-alerts';
import { jakartaDate } from '@/lib/date';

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
const CashierLockOverlay = dynamic(() => import('@/components/pos/CashierLockOverlay'), { ssr: false });

const VISIBILITY_CATALOG_REFRESH_COOLDOWN_MS = 30_000;
const EXPIRY_ALERT_WINDOW_DAYS = 7;
const ESC_CLEAR_CONFIRM_WINDOW_MS = 3000;
const OUTBOX_AUTO_RETRY_COOLDOWN_MS = 15_000;
const BRANCH_REASSIGN_POLL_MS = 30_000;
const MS_PER_MINUTE = 60_000;

function buildScreenLockKey(tenantId: string, outletId: string, userId: string): string {
  return `fahinex_screen_locked:${tenantId || 'default'}:${outletId || 'default'}:${userId || 'anon'}`;
}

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
  const [selectedGlobalDiscountId, setSelectedGlobalDiscountId] = useState<string | null>(null);
  const [manualDiscountOverride, setManualDiscountOverride] = useState(false);
  const { environment } = useDeviceEnvironment();
  const [devicePrefs, setDevicePrefs] = useState<DevicePrintPreferences>(DEFAULT_DEVICE_PREFERENCES);
  const lastCatalogVisibilityRefreshRef = useRef<number>(0);
  const lastEscClearAtRef = useRef<number>(0);

  const applyCart = useCallback((next: CartItem[]) => {
    if (next.length === 0) {
      lastEscClearAtRef.current = 0;
    }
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
  const [activeMemberBenefits, setActiveMemberBenefits] = useState<MemberBenefitRecord[]>([]);
  const [selectedCustomer, setSelectedCustomer] = useState<LoyaltyCustomerRecord | null>(null);
  const [redeemLoyaltyReward, setRedeemLoyaltyReward] = useState(false);
  const [redeemCashback, setRedeemCashback] = useState(false);
  const [selectedFreeBenefitIds, setSelectedFreeBenefitIds] = useState<string[]>([]);
  const pendingQrisLoyaltyRef = useRef<{
    saleId: string;
    loyalty: {
      customer_name?: string;
      stamps_before?: number;
      stamps_earned?: number;
      stamps_redeemed?: number;
      stamp_balance?: number;
      stamps_target?: number;
      reward_unlocked?: boolean;
      total_visits?: number;
      cashback_earned?: number;
      cashback_redeemed?: number;
      cashback_balance?: number;
      member_discount?: number;
      free_items?: Array<{ qty: number; product_name: string }>;
      skipped_free_items?: Array<{ product_name: string; reason: string }>;
    };
  } | null>(null);
  const { showToast } = useToast();

  const showLoyaltyOutcomeToast = useCallback(
    (l: {
      customer_name?: string;
      stamps_before?: number;
      stamps_earned?: number;
      stamps_redeemed?: number;
      stamp_balance?: number;
      stamps_target?: number;
      reward_unlocked?: boolean;
      total_visits?: number;
      cashback_earned?: number;
      cashback_redeemed?: number;
      free_items?: Array<{ qty: number; product_name: string }>;
      skipped_free_items?: Array<{ product_name: string; reason: string }>;
    }) => {
      const parts: string[] = [];
      if (typeof l.stamps_earned === 'number' && l.stamps_earned > 0) {
        const visitLabel =
          typeof l.total_visits === 'number' && l.total_visits > 0
            ? `Pembelian ke-${l.total_visits} · `
            : '';
        parts.push(
          `${visitLabel}Stempel ${l.customer_name || 'Member'}: ${l.stamps_before ?? 0}/${l.stamps_target ?? 10} → ${l.stamp_balance ?? 0}/${l.stamps_target ?? 10} (+${l.stamps_earned})${l.reward_unlocked ? ' · Siap tukar hadiah!' : ''}`
        );
      } else if (typeof l.stamps_redeemed === 'number' && l.stamps_redeemed > 0) {
        parts.push(
          `Tukar ${l.stamps_redeemed} stempel → sisa ${l.stamp_balance ?? 0}/${l.stamps_target ?? 10}`
        );
      }
      if ((l.cashback_redeemed ?? 0) > 0) {
        parts.push(`Pakai cashback -Rp ${Math.round(l.cashback_redeemed!).toLocaleString('id-ID')}`);
      }
      if ((l.cashback_earned ?? 0) > 0) {
        parts.push(`Cashback +Rp ${Math.round(l.cashback_earned!).toLocaleString('id-ID')}`);
      }
      if (Array.isArray(l.free_items) && l.free_items.length > 0) {
        parts.push(
          `Gratis: ${l.free_items.map(fi => `${fi.qty}x ${fi.product_name}`).join(', ')}`
        );
      }
      if (parts.length > 0) {
        showToast(parts.join(' · '), 'info');
      }
      if (Array.isArray(l.skipped_free_items) && l.skipped_free_items.length > 0) {
        const skippedNames = l.skipped_free_items.map(s => s.product_name).join(', ');
        showToast(`Bonus gratis dilewati karena stok habis: ${skippedNames}`, 'warning');
      }
    },
    [showToast]
  );
  const { settings: storeSettings, refreshSettings, updateSettings } = useStoreSettings();
  const effectivePrintSettings = useMemo(
    () => resolveEffectivePrintSettings(storeSettings, devicePrefs),
    [storeSettings, devicePrefs]
  );
  const effectiveLayoutMode = useMemo(
    () => resolveEffectivePosLayout(storeSettings, devicePrefs),
    [storeSettings, devicePrefs]
  );
  const [showCatalogCartSheet, setShowCatalogCartSheet] = useState(false);
  const handleLayoutModeChange = useCallback((nextMode: PosLayoutMode) => {
    const nextPrefs = writeDevicePreferences(
      { tenantId: tenantIdRef.current, outletId: outletIdRef.current },
      { pos_layout_override: nextMode }
    );
    setDevicePrefs(nextPrefs);
  }, []);
  const [adminInitialTab, setAdminInitialTab] = useState<'products' | 'settings' | 'procurement' | 'stock-trends'>('products');
  const [hasCatalogProducts, setHasCatalogProducts] = useState(true);
  const [refreshingKasir, setRefreshingKasir] = useState(false);
  const [desktopRuntime, setDesktopRuntime] = useState(false);
  const [browserOffline, setBrowserOffline] = useState(false);
  const [serverUnreachable, setServerUnreachable] = useState(false);
  const isOffline = browserOffline || serverUnreachable;
  const reachabilityRef = useRef(new ServerReachabilityTracker());
  const discountRef = useRef<number>(0);
  const [offlineOutbox, setOfflineOutbox] = useState<OfflineSaleOutboxEntry[]>([]);
  const [syncingOutbox, setSyncingOutbox] = useState(false);
  const [showOutboxModal, setShowOutboxModal] = useState(false);
  const [outboxDeleteTarget, setOutboxDeleteTarget] = useState<OfflineSaleOutboxEntry | null>(null);
  const [deletingOutboxEntry, setDeletingOutboxEntry] = useState(false);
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
            setRedeemCashback(false);
            setSelectedFreeBenefitIds([]);
          }
        }
      }
    } catch {
      // Keep default loyalty settings offline
    }
  }, []);

  const fetchActiveMemberBenefits = useCallback(async () => {
    try {
      const res = await fetch('/api/loyalty/benefits?active_only=true', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        setActiveMemberBenefits(Array.isArray(data.items) ? (data.items as MemberBenefitRecord[]) : []);
      }
    } catch {
      // Non-fatal offline fallback
    }
  }, []);

  const handleSelectCustomer = useCallback((customer: LoyaltyCustomerRecord | null) => {
    setSelectedCustomer(customer);
    setRedeemLoyaltyReward(false);
    setRedeemCashback(false);
    setSelectedFreeBenefitIds([]);
  }, []);

  const handleToggleFreeBenefit = useCallback((benefitId: string) => {
    setSelectedFreeBenefitIds(prev =>
      prev.includes(benefitId) ? prev.filter(id => id !== benefitId) : [...prev, benefitId]
    );
  }, []);

  useEffect(() => {
    const onLoyaltyUpdated = (e: Event) => {
      const detail = (e as CustomEvent<LoyaltyProgramConfig | undefined>).detail;
      if (detail && typeof detail.enabled === 'boolean') {
        setLoyaltyProgram(detail);
        if (!detail.enabled) {
          setSelectedCustomer(null);
          setRedeemLoyaltyReward(false);
          setRedeemCashback(false);
          setSelectedFreeBenefitIds([]);
        }
      } else {
        void fetchLoyaltyProgram();
      }
    };
    const onBenefitsUpdated = () => {
      void fetchActiveMemberBenefits();
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === LOYALTY_SETTINGS_STORAGE_KEY) {
        void fetchLoyaltyProgram();
      }
    };
    window.addEventListener(LOYALTY_SETTINGS_EVENT, onLoyaltyUpdated);
    window.addEventListener(MEMBER_BENEFITS_EVENT, onBenefitsUpdated);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(LOYALTY_SETTINGS_EVENT, onLoyaltyUpdated);
      window.removeEventListener(MEMBER_BENEFITS_EVENT, onBenefitsUpdated);
      window.removeEventListener('storage', onStorage);
    };
  }, [fetchLoyaltyProgram, fetchActiveMemberBenefits]);

  useDeferredEffect(() => {
    if (mode === 'warung') {
      void refreshProductCache(true);
      void fetchActiveDiscounts();
      void fetchLoyaltyProgram();
      void fetchActiveMemberBenefits();
    }
  }, [mode, fetchActiveDiscounts, fetchLoyaltyProgram, fetchActiveMemberBenefits]);

  useDeferredEffect(() => {
    setDesktopStoreSettingsSnapshot(storeSettings);
  }, [storeSettings]);

  const cartSubtotalForPromo = useMemo(
    () => cart.reduce((s, i) => s + i.subtotal, 0),
    [cart]
  );

  // Auto-evaluate and apply the best eligible global discount dynamically (`QA2-02`)
  useDeferredEffect(() => {
    if (cart.length === 0) {
      setDiscount(0);
      setSelectedGlobalDiscountId(null);
      setManualDiscountOverride(false);
      return;
    }
    if (manualDiscountOverride) return;

    if (selectedGlobalDiscountId) {
      const chosen = activeDiscounts.find(
        d => d.id === selectedGlobalDiscountId && d.discount_type === 'global'
      );
      if (chosen) {
        const chosenAmt = computeGlobalDiscountAmount(chosen, cartSubtotalForPromo);
        if (chosenAmt > 0) {
          setDiscount(prev => (prev === chosenAmt ? prev : chosenAmt));
          return;
        }
      }
      setSelectedGlobalDiscountId(null);
    }

    const best = selectBestGlobalDiscount(activeDiscounts, cartSubtotalForPromo);
    if (best) {
      setSelectedGlobalDiscountId(best.discount.id);
      setDiscount(prev => (prev === best.amount ? prev : best.amount));
    } else {
      setSelectedGlobalDiscountId(null);
      setDiscount(prev => (prev === 0 ? prev : 0));
    }
  }, [cart.length, cartSubtotalForPromo, activeDiscounts, selectedGlobalDiscountId, manualDiscountOverride]);

  const handleDiscountChange = useCallback((nextDiscount: number) => {
    setManualDiscountOverride(true);
    setSelectedGlobalDiscountId(null);
    setDiscount(nextDiscount);
  }, []);

  const handleSelectGlobalDiscount = useCallback(
    (discountId: string | null) => {
      if (!discountId) {
        setManualDiscountOverride(true);
        setSelectedGlobalDiscountId(null);
        setDiscount(0);
        return;
      }
      const chosen = activeDiscounts.find(
        d => d.id === discountId && d.discount_type === 'global'
      );
      if (!chosen) return;
      const amount = computeGlobalDiscountAmount(chosen, cartSubtotalForPromo);
      if (amount <= 0) return;
      setManualDiscountOverride(false);
      setSelectedGlobalDiscountId(chosen.id);
      setDiscount(amount);
    },
    [activeDiscounts, cartSubtotalForPromo]
  );

  const [paying, setPaying] = useState(false);
  const [userRole, setUserRole] = useState<string>('');
  const [aiAssistantEnabled, setAiAssistantEnabled] = useState(false);
  const [localCupsPrintEnabled, setLocalCupsPrintEnabled] = useState(false);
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
  const [userName, setUserName] = useState<string>('Kasir');

  const [activeSession, setActiveSession] = useState<CashSession | null>(null);
  const activeSessionRef = useRef<CashSession | null>(null);
  useEffect(() => {
    activeSessionRef.current = activeSession;
  }, [activeSession]);
  const [checkingSession, setCheckingSession] = useState(true);
  const [sessionLoadError, setSessionLoadError] = useState('');
  const [showCloseSessionModal, setShowCloseSessionModal] = useState(false);
  const [logoutAfterShiftClose, setLogoutAfterShiftClose] = useState(false);
  const [adminRefreshSignal, setAdminRefreshSignal] = useState(0);
  const [isScreenLocked, setIsScreenLocked] = useState(false);
  const offlineOutboxRef = useRef<OfflineSaleOutboxEntry[]>([]);
  const lastAutoRetryAtRef = useRef<number>(0);
  const lastActivityAtRef = useRef<number>(0);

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
  const [cashMoveAmountWarning, setCashMoveAmountWarning] = useState<string | null>(null);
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
  const expiryShownThisLoadRef = useRef('');
  const [lowStockAlertItems, setLowStockAlertItems] = useState<LowStockAlertItem[]>([]);
  const [showLowStockModal, setShowLowStockModal] = useState(false);
  const lowStockPromptedScopeRef = useRef('');
  const [catalogVersion, setCatalogVersion] = useState(0);

  useEffect(() => {
    return subscribeProductCache(() => {
      setCatalogVersion(v => v + 1);
    });
  }, []);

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

  const redirectToSessionExpired = useCallback(() => {
    if (typeof window !== 'undefined' && window.location.pathname !== '/login') {
      window.location.href = '/login?reason=session_expired';
    }
  }, []);

  const fetchActiveSession = useCallback(async () => {
    setCheckingSession(true);
    setSessionLoadError('');
    try {
      const res = await fetch('/api/cashier-sessions/active', { cache: 'no-store' });
      if (res.status === 401) {
        redirectToSessionExpired();
        return;
      }
      const sData = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSessionLoadError(
          extractHttpResponseError(res, sData, 'Gagal memeriksa sesi kasir aktif.').message
        );
        return;
      }
      setActiveSession(sData.session ?? null);
      if (sData.session) {
        void fetchCashStatus();
      } else {
        setCashStatus(null);
      }
    } catch {
      setSessionLoadError(
        'Gagal memeriksa sesi kasir karena koneksi ke server terputus. Periksa jaringan Anda.'
      );
    } finally {
      setCheckingSession(false);
    }
  }, [fetchCashStatus, redirectToSessionExpired]);

  // Fetch current user details on load to get the role (guarded against StrictMode duplicate bootstrap)
  const bootstrapDoneRef = useRef(false);
  useEffect(() => {
    if (bootstrapDoneRef.current) return;
    bootstrapDoneRef.current = true;
    fetch('/api/auth/me', { cache: 'no-store' })
      .then(async res => {
        if (res.status === 401) {
          redirectToSessionExpired();
          return;
        }
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setSessionLoadError(
            extractHttpResponseError(res, data, 'Gagal memuat profil pengguna.').message
          );
          setCheckingSession(false);
          return;
        }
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
          const nextAiEnabled = data.features?.ai_assistant === true;
          setAiAssistantEnabled(nextAiEnabled);
          if (!nextAiEnabled) setIsAiOpen(false);
          setLocalCupsPrintEnabled(data.features?.local_cups_print === true);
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
          const resolvedName = data.full_name || data.username;
          userNameRef.current = resolvedName;
          setUserName(resolvedName);
        }
        // Check active session (warehouse and admin roles never open cash register sessions)
        if (data.role !== 'warehouse' && data.role !== 'admin') {
          await fetchActiveSession();
        } else {
          setCheckingSession(false);
        }

        // Check if catalog has at least 1 product for Day-1 onboarding / admin workspace
        if (isManagementRole(data.role)) {
          fetch('/api/products?limit=1')
            .then(pRes => (pRes.ok ? pRes.json() : null))
            .then(pData => {
              if (pData && typeof pData.total === 'number') {
                setHasCatalogProducts(pData.total > 0);
              }
            })
            .catch(() => {});
        }
        if (isManagementRole(data.role) || data.role === 'warehouse') {
          void fetchExpiringAlertItems();
        }
      })
      .catch(() => {
        setSessionLoadError(
          'Koneksi ke server terputus saat memuat sesi pengguna. Periksa jaringan Anda.'
        );
        setCheckingSession(false);
      });
  }, [fetchActiveSession, fetchExpiringAlertItems, exchangeDesktopSessionGrant, redirectToSessionExpired]);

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
          if (res.status === 401) {
            redirectToSessionExpired();
            return;
          }
          showToast(extractHttpResponseError(res, data, 'Gagal berpindah cabang.').message, 'error');
          return;
        }
        draftReady.current = false;
        applyCart([]);
        setDiscount(0);
        setSelectedCustomer(null);
        setRedeemLoyaltyReward(false);
        setRedeemCashback(false);
        setSelectedFreeBenefitIds([]);
        setPendingPrintReceipt(null);
        outletIdRef.current = targetOutletId;
        lastReceiptRef.current = null;
        setOutletId(targetOutletId);
        expiryPromptedScopeRef.current = '';
        expiryShownThisLoadRef.current = '';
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
          fetchActiveMemberBenefits(),
          refreshOutlets(),
          ...(isManagementRole(userRole) || userRole === 'warehouse'
            ? [fetchExpiringAlertItems()]
            : []),
        ]);

        await fetchActiveSession();
        setAdminRefreshSignal(prev => prev + 1);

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
      fetchActiveMemberBenefits,
      refreshOutlets,
      fetchActiveSession,
      fetchExpiringAlertItems,
      exchangeDesktopSessionGrant,
      redirectToSessionExpired,
      userId,
      userRole,
    ]
  );

  // Trigger non-spammy proactive expiry alert modal once per scope/session after shift is active
  useDeferredEffect(() => {
    if (!userId || (!isManagementRole(userRole) && userRole !== 'warehouse') || checkingSession || !activeSession) return;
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
    expiryShownThisLoadRef.current = scopeKey;
    setShowExpiryModal(true);
  }, [userId, userRole, tenantId, outletId, checkingSession, activeSession, pendingQrisSale, quickAddBarcode, expiringItems.length]);

  // Proactive daily low-stock modal (Owner & Admin Toko; Warehouse handles its own view) — never stacks/chains behind ExpiryAlertModal on the same load
  useDeferredEffect(() => {
    if (!userId || !isManagementRole(userRole) || checkingSession || !activeSession) return;
    if (showExpiryModal || pendingQrisSale || quickAddBarcode) return;
    const scopeKey = `${tenantId}:${outletId}`;
    if (expiryShownThisLoadRef.current === scopeKey) return;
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
  }, [userId, userRole, tenantId, outletId, checkingSession, activeSession, showExpiryModal, pendingQrisSale, quickAddBarcode, catalogVersion]);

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

  useEffect(() => {
    discountRef.current = discount;
  }, [discount]);

  useDeferredEffect(() => {
    setDesktopRuntime(isTauriDesktop());
  }, []);

  const buildCartHandoffPayload = useCallback(
    (items: CartItem[], activeDiscount: number): OfflineCartHandoffPayload => ({
      scope_key: buildOfflineScopeKey(tenantIdRef.current, outletIdRef.current),
      discount: Math.max(0, Number(activeDiscount) || 0),
      items: items.slice(0, 200).map(item => ({
        id: item.id,
        is_manual: item.id.startsWith('custom-'),
        barcode: item.barcode || '',
        name: item.name,
        qty: Math.max(1, Math.floor(Number(item.qty) || 1)),
        price: Number(item.price) || 0,
        subtotal: Number(item.subtotal) || 0,
        base_price: typeof item.basePrice === 'number' ? item.basePrice : null,
        max_stock: typeof item.maxStock === 'number' ? Math.max(0, Math.floor(item.maxStock)) : null,
      })),
    }),
    []
  );

  const stageCartToDesktop = useCallback(
    (items: CartItem[], activeDiscount: number, checkoutBusyFlag?: boolean) => {
      if (!isTauriDesktop()) return Promise.resolve();
      return offlineStageCartHandoff(
        buildCartHandoffPayload(items, activeDiscount),
        checkoutBusyFlag
      ).catch(() => {});
    },
    [buildCartHandoffPayload]
  );

  const handleSwitchToOfflinePos = useCallback(async () => {
    if (!isTauriDesktop()) return;
    await stageCartToDesktop(cartRef.current, discountRef.current, false);
    try {
      await openOfflinePos('manual');
    } catch (err) {
      showToast(
        `Gagal membuka Mode Offline: ${err instanceof Error ? err.message : String(err)}`,
        'error'
      );
    }
  }, [stageCartToDesktop, showToast]);

  const reportTransportFailure = useCallback((err: unknown) => {
    if (!isTransportFailureError(err)) return;
    const step = reachabilityRef.current.recordFailure(true);
    if (step.changed || step.offline) {
      setServerUnreachable(true);
    }
    if (isTauriDesktop() && typeof window !== 'undefined') {
      void checkServerHealthNative(window.location.origin)
        .then(res => {
          if (res.ok) {
            reachabilityRef.current.recordSuccess(true);
            setServerUnreachable(false);
          }
        })
        .catch(() => {});
    }
  }, []);

  // Write-through debounced cart mirror into Tauri host memory for cross-origin failover
  useEffect(() => {
    if (!desktopRuntime) return;
    if (pendingQrisSale) {
      // Jangan mirror keranjang QRIS yang sudah terkirim agar tidak tertagih ganda sebagai tunai saat failover.
      void stageCartToDesktop([], 0, true);
      return;
    }
    const timer = setTimeout(() => {
      void stageCartToDesktop(cart, discount, false);
    }, 250);
    return () => clearTimeout(timer);
  }, [desktopRuntime, cart, discount, tenantId, outletId, pendingQrisSale, stageCartToDesktop]);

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
    if (isManagementRole(userRole)) {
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
        pricing_tiers: localProd.pricing_tiers?.map((t, idx) => ({
          id: t.id ?? `${localProd.id}-tier-${idx}`,
          product_id: t.product_id ?? localProd.id,
          min_qty: Number(t.min_qty),
          tier_price: Number(t.tier_price),
          name: t.name,
          starts_at: t.starts_at ?? null,
          expires_at: t.expires_at ?? null,
        })),
        active_discount: localProd.active_discount
          ? {
              ...localProd.active_discount,
              discount_value: Number(localProd.active_discount.discount_value),
            }
          : null,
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

    if (isOffline) {
      if (!applyLocalProduct(getProductByBarcodeLocal(barcode))) {
        showToast(`Mode offline: barcode "${barcode}" tidak ditemukan di katalog lokal.`, 'warning');
      }
      return;
    }

    try {
      const res = await fetch(`/api/products/lookup?barcode=${encodeURIComponent(barcode)}`);
      if (res.status === 401) {
        redirectToSessionExpired();
        return;
      }
      if (res.status === 404) {
        setQuickAddBarcode(barcode);
        return;
      }
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        const parsedErr = extractHttpResponseError(res, errBody, 'Gagal membaca produk. Coba lagi.');
        if (res.status === 409 && parsedErr.code === 'product_inactive') {
          showToast(parsedErr.message, 'warning');
          return;
        }
        showToast(parsedErr.message, 'error');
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
    } catch (err) {
      reportTransportFailure(err);
      if (applyLocalProduct(getProductByBarcodeLocal(barcode))) {
        showToast('Offline: produk diambil dari katalog lokal perangkat.', 'info');
      } else {
        showToast('Koneksi bermasalah dan produk tidak ada di katalog lokal.', 'error');
      }
    }
  }, [applyCart, isOffline, reportTransportFailure, redirectToSessionExpired, showToast]);

  // ── Catalog selection with explicit quantity (from Kasir Tambah Barang modal) ─
  const handleAddCatalogItemWithQty = useCallback(async (barcode: string, qty: number) => {
    const safeQty = Math.max(1, Math.floor(qty));
    const applyWithData = (data: {
      id: string;
      barcode: string;
      name: string;
      price?: string | number;
      sell_price?: string | number;
      stock?: string | number;
      stock_qty?: string | number;
      auto_convert_stock?: number;
      effective_stock?: number;
    }) => {
      const existingBefore = cartRef.current.find(i => i.id === data.id);
      const targetQty = (existingBefore?.qty ?? 0) + safeQty;
      const firstStep = addScannedProductToCart(cartRef.current, {
        ...data,
        price: data.price ?? data.sell_price ?? 0,
      });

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
    };

    const tryLocalFallback = (): boolean => {
      const localProd = getProductByBarcodeLocal(barcode);
      if (!localProd) return false;
      if (Number(localProd.sell_price) <= 0) {
        showToast(`Harga jual "${localProd.name}" belum diatur oleh Pemilik.`, 'warning');
        return true;
      }
      applyWithData(localProd);
      return true;
    };

    if (isOffline) {
      if (!tryLocalFallback()) {
        showToast(`Mode offline: barcode "${barcode}" tidak ditemukan di katalog lokal.`, 'warning');
      }
      return;
    }

    try {
      const res = await fetch(`/api/products/lookup?barcode=${encodeURIComponent(barcode)}`);
      if (res.status === 401) {
        redirectToSessionExpired();
        return;
      }
      if (res.status === 404) {
        setQuickAddBarcode(barcode);
        return;
      }
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        const parsedErr = extractHttpResponseError(
          res,
          errBody,
          'Gagal membaca produk dari katalog. Coba lagi.'
        );
        if (res.status === 409 && parsedErr.code === 'product_inactive') {
          showToast(parsedErr.message, 'warning');
          return;
        }
        showToast(parsedErr.message, 'error');
        return;
      }
      const { data } = await res.json();
      if (Number(data?.sell_price ?? data?.price ?? 0) <= 0) {
        showToast(`Harga jual "${data?.name || barcode}" belum diatur oleh Pemilik.`, 'warning');
        return;
      }
      applyWithData(data);
    } catch (err) {
      reportTransportFailure(err);
      if (tryLocalFallback()) {
        showToast('Offline: produk diambil dari katalog lokal perangkat.', 'info');
      } else {
        showToast('Koneksi bermasalah dan produk tidak ada di katalog lokal.', 'error');
      }
    }
  }, [applyCart, isOffline, reportTransportFailure, redirectToSessionExpired, showToast]);

  // ── Quick Add Product → inject into cart after save ────────────────────────
  const handleQuickAddSaved = useCallback((product: { id: string; barcode: string; name: string; price: number; stock: number }, qty = 1) => {
    setQuickAddBarcode(null);
    const safeQty = Math.max(1, Math.floor(qty));
    const stockInfo = computeEffectiveStock(product.stock, 0);
    applyCart([
      ...cartRef.current,
      {
        id:       product.id,
        barcode:  product.barcode,
        name:     product.name,
        qty:      safeQty,
        price:    product.price,
        subtotal: product.price * safeQty,
        basePrice: product.price,
        maxStock: stockInfo.maxStock,
        directStock: stockInfo.directStock,
        autoConvertStock: 0,
      },
    ]);
    void refreshProductCache(true);
    showToast(`"${product.name}" disimpan ke daftar produk & ditambahkan ke keranjang.`, 'success');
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
      if (userRole !== 'owner' && userRole !== 'cashier') return;
      const journal = JSON.parse(localStorage.getItem(checkoutKey) || 'null');
      const recoverUuid = journal?.payload?.checkout_key ?? journal?.checkout_key;
      const res = await fetch('/api/sales/recover' + (recoverUuid ? '?key=' + encodeURIComponent(recoverUuid) : ''));
      if (!res.ok || !active) return;
      const { sale } = await res.json();
      if (!sale) return;
      const receipt = { ...sale.receipt, timestamp: new Date(sale.receipt.timestamp) };
      if (sale.status === 'pending') {
        pendingQrisLoyaltyRef.current = sale.loyalty
          ? { saleId: String(sale.saleId), loyalty: sale.loyalty }
          : null;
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
  }, [userId, userRole, tenantId, outletId, showToast, applyCart, syncCartStockFromCatalog]);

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

  const syncOfflineOutbox = useCallback(async (options?: { notifyEmpty?: boolean; forceRetry?: boolean }) => {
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
        let report = await offlineSyncNow(scopeKey, Boolean(options?.forceRetry));
        if (report.status === 'auth_required') {
          const refreshed = await exchangeDesktopSessionGrant({ force: true });
          if (refreshed) {
            report = await offlineSyncNow(scopeKey, Boolean(options?.forceRetry));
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
        } else if (report.status === 'tenant_suspended') {
          showToast(
            report.message ||
              'Akun toko sedang ditangguhkan. Sinkronisasi dijeda sementara (data lokal tetap aman).',
            'warning'
          );
        } else if (report.status === 'forbidden') {
          showToast(
            report.message || 'Akun Anda tidak memiliki izin untuk menyinkronkan antrean ini.',
            'error'
          );
        } else if (report.status === 'shift_required') {
          showToast('Buka shift kasir terlebih dahulu sebelum menyinkronkan transaksi offline.', 'warning');
        } else if (report.status === 'auth_required') {
          showToast('Sesi sinkronisasi desktop perlu login ulang.', 'warning');
        } else if (report.status === 'error') {
          showToast(report.message || 'Gagal menyinkronkan antrean desktop.', 'error');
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
      if (summary.stoppedReason === 'unauthorized') {
        showToast(
          summary.stoppedMessage ||
            'Sesi Anda telah berakhir. Silakan masuk kembali untuk melanjutkan sinkronisasi.',
          'warning'
        );
        redirectToSessionExpired();
      } else if (summary.stoppedReason === 'subscription_expired') {
        showToast(
          summary.stoppedMessage ||
            'Masa langganan toko telah berakhir. Sinkronisasi dijeda sementara (data lokal tetap aman).',
          'warning'
        );
      } else if (summary.stoppedReason === 'shift_required') {
        showToast(
          summary.stoppedMessage ||
            'Buka shift kasir terlebih dahulu sebelum menyinkronkan transaksi offline.',
          'warning'
        );
      } else if (summary.stoppedReason === 'forbidden') {
        showToast(
          summary.stoppedMessage ||
            'Akses ditolak saat menyinkronkan transaksi offline.',
          'error'
        );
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
  }, [reloadOfflineOutbox, showToast, fetchCashStatus, exchangeDesktopSessionGrant, redirectToSessionExpired]);

  const handleRetryConflictEntry = useCallback(async (checkoutKey: string) => {
    const scopeKey = buildOfflineScopeKey(tenantIdRef.current, outletIdRef.current);
    await idbRequeueOfflineSale(checkoutKey, scopeKey);
    await reloadOfflineOutbox();
    await syncOfflineOutbox({ notifyEmpty: true });
  }, [reloadOfflineOutbox, syncOfflineOutbox]);

  // ── Direct Online Sync across Kasir / Admin / Gudang (`QA2-09`) ────────────
  const handleDirectOnlineSync = useCallback(async () => {
    if (refreshingKasir) return;
    setRefreshingKasir(true);
    try {
      await syncOfflineOutbox({ notifyEmpty: false, forceRetry: true });
      await Promise.all([
        syncCartStockFromCatalog(true),
        refreshSettings(true),
        fetchActiveDiscounts(),
        fetchLoyaltyProgram(),
        fetchActiveMemberBenefits(),
        activeSession ? fetchCashStatus() : Promise.resolve(),
      ]);
      if (mode === 'admin') {
        setAdminRefreshSignal(prev => prev + 1);
      }
      showToast('Data katalog, pengaturan, diskon, dan antrean berhasil disinkronkan.', 'success');
    } catch (err) {
      reportTransportFailure(err);
      showToast('Gagal menyinkronkan data. Periksa koneksi server.', 'error');
    } finally {
      setRefreshingKasir(false);
    }
  }, [
    refreshingKasir,
    syncOfflineOutbox,
    syncCartStockFromCatalog,
    refreshSettings,
    fetchActiveDiscounts,
    fetchLoyaltyProgram,
    fetchActiveMemberBenefits,
    activeSession,
    fetchCashStatus,
    mode,
    showToast,
    reportTransportFailure,
  ]);

  const handleConfirmDiscardOutboxEntry = useCallback(async () => {
    if (!outboxDeleteTarget || deletingOutboxEntry) return;
    if (
      !isManagementRole(userRole) ||
      (outboxDeleteTarget.status !== 'conflict' && outboxDeleteTarget.status !== 'dead_letter')
    ) {
      setOutboxDeleteTarget(null);
      return;
    }
    setDeletingOutboxEntry(true);
    try {
      await idbDeleteOfflineSale(outboxDeleteTarget.checkout_key);
      const remaining = await reloadOfflineOutbox();
      if (remaining.length === 0) setShowOutboxModal(false);
      showToast('Transaksi dihapus dari antrean offline.', 'info');
    } catch (err) {
      console.error('Gagal menghapus transaksi dari antrean offline:', err);
      showToast('Gagal menghapus transaksi dari antrean offline.', 'error');
    } finally {
      setDeletingOutboxEntry(false);
      setOutboxDeleteTarget(null);
    }
  }, [outboxDeleteTarget, deletingOutboxEntry, userRole, reloadOfflineOutbox, showToast]);

  useEffect(() => {
    offlineOutboxRef.current = offlineOutbox;
  }, [offlineOutbox]);

  // QA-19: Cashier idle auto-lock + sessionStorage anti-F5 bypass
  const lockStorageKey = useMemo(
    () => buildScreenLockKey(tenantId, outletId, userId),
    [tenantId, outletId, userId]
  );

  const lockCashierScreen = useCallback(() => {
    if (isOffline || pendingQrisSale) return;
    if (userRole === 'warehouse' || userRole === 'admin') return;
    setIsScreenLocked(true);
    try {
      sessionStorage.setItem(lockStorageKey, '1');
    } catch {
      // ignore sessionStorage restrictions
    }
  }, [isOffline, pendingQrisSale, userRole, lockStorageKey]);

  const unlockCashierScreen = useCallback(
    (unlockedBy: 'self' | 'owner_override' | 'admin_override') => {
      setIsScreenLocked(false);
      lastActivityAtRef.current = Date.now();
      try {
        sessionStorage.removeItem(lockStorageKey);
      } catch {
        // ignore sessionStorage restrictions
      }
      if (unlockedBy === 'owner_override') {
        showToast('Layar kasir dibuka kembali oleh Owner.', 'info');
      } else if (unlockedBy === 'admin_override') {
        showToast('Layar kasir dibuka kembali oleh Admin Cabang.', 'info');
      } else {
        showToast('Layar kasir dibuka kembali.', 'success');
      }
    },
    [lockStorageKey, showToast]
  );

  useEffect(() => {
    if (!userId || userRole === 'warehouse' || userRole === 'admin') return;
    let shouldLock = false;
    try {
      shouldLock = sessionStorage.getItem(lockStorageKey) === '1';
    } catch {
      return;
    }
    if (!shouldLock) return;
    const timer = window.setTimeout(() => {
      setIsScreenLocked(true);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [lockStorageKey, userId, userRole]);

  useEffect(() => {
    const minutes = Number(storeSettings.idle_lock_minutes ?? 0);
    if (!minutes || minutes <= 0) return;
    if (mode !== 'warung' || isScreenLocked || isOffline || Boolean(pendingQrisSale)) return;
    if (userRole !== 'owner' && userRole !== 'cashier') return;

    const timeoutMs = minutes * MS_PER_MINUTE;
    lastActivityAtRef.current = Date.now();

    const bumpActivity = () => {
      lastActivityAtRef.current = Date.now();
    };
    const events: Array<keyof WindowEventMap> = ['pointerdown', 'keydown', 'wheel', 'touchstart'];
    events.forEach(ev => window.addEventListener(ev, bumpActivity, { passive: true }));

    const timer = window.setInterval(() => {
      if (Date.now() - lastActivityAtRef.current >= timeoutMs) {
        lockCashierScreen();
      }
    }, 10_000);

    return () => {
      window.clearInterval(timer);
      events.forEach(ev => window.removeEventListener(ev, bumpActivity));
    };
  }, [storeSettings.idle_lock_minutes, mode, isScreenLocked, isOffline, pendingQrisSale, userRole, lockCashierScreen]);

  // QA-02: Live branch reassignment sync for Warehouse, Admin & Cashier roles (skip Cashier with open shift)
  const hasActiveCashSession = Boolean(activeSession);
  useEffect(() => {
    if (!userId || (userRole !== 'warehouse' && userRole !== 'admin' && userRole !== 'cashier')) return;
    if (userRole === 'cashier' && hasActiveCashSession) return;
    let checking = false;
    const checkReassignment = async () => {
      if (checking || (typeof navigator !== 'undefined' && !navigator.onLine)) return;
      if (userRole === 'cashier' && activeSessionRef.current) return;
      checking = true;
      try {
        const res = await fetch('/api/auth/me', { cache: 'no-store' });
        if (!res.ok) return;
        const me = (await res.json().catch(() => ({}))) as {
          outlet_id?: string;
          outlet_name?: string;
          outlets?: OutletSummary[];
        };
        if (me.outlet_id && outletIdRef.current && me.outlet_id !== outletIdRef.current) {
          const nextOutletId = me.outlet_id;
          if (Array.isArray(me.outlets)) {
            setOutlets(me.outlets);
          }
          const nextOutletName =
            me.outlets?.find(o => o.id === nextOutletId)?.name || me.outlet_name || 'cabang baru';
          outletIdRef.current = nextOutletId;
          setOutletId(nextOutletId);
          clearProductCache();
          setDesktopScopeContext({
            tenantId: tenantIdRef.current,
            outletId: nextOutletId,
            outletName: nextOutletName,
          });
          setProductCacheScope(tenantIdRef.current, nextOutletId);
          if (isTauriDesktop()) {
            void exchangeDesktopSessionGrant({
              force: true,
              tId: tenantIdRef.current,
              oId: nextOutletId,
              uId: userId,
            });
          }
          await Promise.all([
            refreshSettings(true),
            refreshOutlets(),
            ...(isManagementRole(userRole) || userRole === 'warehouse'
              ? [fetchExpiringAlertItems()]
              : [refreshProductCache(true), fetchActiveDiscounts()]),
          ]);
          setAdminRefreshSignal(prev => prev + 1);
          showToast(`Cabang Anda dipindahkan ke ${nextOutletName}. Data telah disegarkan.`, 'info');
        }
      } catch {
        // Ignore transient network failures
      } finally {
        checking = false;
      }
    };

    const onFocus = () => { void checkReassignment(); };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void checkReassignment();
      }
    };
    const onReassigned = () => { void checkReassignment(); };
    window.addEventListener('focus', onFocus);
    window.addEventListener('fahinex-outlet-reassigned', onReassigned);
    document.addEventListener('visibilitychange', onVisibility);
    const pollId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void checkReassignment();
      }
    }, BRANCH_REASSIGN_POLL_MS);

    return () => {
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('fahinex-outlet-reassigned', onReassigned);
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearInterval(pollId);
    };
  }, [
    userId,
    userRole,
    hasActiveCashSession,
    refreshSettings,
    refreshOutlets,
    fetchExpiringAlertItems,
    fetchActiveDiscounts,
    exchangeDesktopSessionGrant,
    showToast,
  ]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const initTimer = setTimeout(() => setBrowserOffline(!navigator.onLine), 0);

    const runWebProbe = async (immediate = false) => {
      if (isTauriDesktop() || !navigator.onLine) return;
      const res = await probeServerHealth();
      const step = res.ok
        ? reachabilityRef.current.recordSuccess(immediate)
        : reachabilityRef.current.recordFailure();
      setServerUnreachable(step.offline);
      if (res.ok && !step.offline) {
        const hasQueued = offlineOutboxRef.current.some(e => e.status === 'queued');
        const cooldownElapsed = Date.now() - lastAutoRetryAtRef.current >= OUTBOX_AUTO_RETRY_COOLDOWN_MS;
        if (step.changed || (hasQueued && cooldownElapsed)) {
          lastAutoRetryAtRef.current = Date.now();
          void syncOfflineOutbox();
        }
      }
    };

    const onOnline = () => {
      setBrowserOffline(false);
      void runWebProbe(true);
    };
    const onOffline = () => setBrowserOffline(true);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void runWebProbe();
      }
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    document.addEventListener('visibilitychange', onVisibility);

    let unlistenHealth: (() => void) | null = null;
    let unlistenOutbox: (() => void) | null = null;
    let cancelled = false;
    let pollTimer: ReturnType<typeof setInterval> | null = null;

    if (isTauriDesktop()) {
      void listenTauriEvent<ServerHealthEventPayload>('fahinex://server-health', payload => {
        if (!payload) return;
        if (!payload.reachable) {
          reachabilityRef.current.recordFailure(true);
          setServerUnreachable(true);
          if (payload.switching_to_offline) {
            void stageCartToDesktop(cartRef.current, discountRef.current, false);
          }
        } else {
          reachabilityRef.current.recordSuccess(true);
          setServerUnreachable(false);
          void syncOfflineOutbox();
        }
      }).then(fn => {
        if (cancelled) fn();
        else unlistenHealth = fn;
      });
      void listenTauriEvent<unknown>('fahinex://outbox-updated', () => {
        void reloadOfflineOutbox().then(list => {
          if (list.some(e => e.status === 'queued') && !reachabilityRef.current.isOffline()) {
            void syncOfflineOutbox();
          }
        });
      }).then(fn => {
        if (cancelled) fn();
        else unlistenOutbox = fn;
      });
    } else {
      pollTimer = setInterval(() => {
        if (document.visibilityState === 'visible' && navigator.onLine) {
          void runWebProbe();
        }
      }, WEB_HEALTH_POLL_INTERVAL_MS);
    }

    return () => {
      cancelled = true;
      clearTimeout(initTimer);
      if (pollTimer) clearInterval(pollTimer);
      if (unlistenHealth) unlistenHealth();
      if (unlistenOutbox) unlistenOutbox();
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [syncOfflineOutbox, reloadOfflineOutbox, stageCartToDesktop]);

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
    if (isOffline && method !== 'CASH') {
      showToast('Mode offline hanya mendukung pembayaran Tunai. Hubungkan server untuk QRIS, Transfer, atau Gabungan.', 'warning');
      return;
    }
    checkoutBusy.current = true;
    setPaying(true);
    let enteredPendingQris = false;
    void stageCartToDesktop(cartRef.current, discountRef.current, true);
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
      const stampRewardDiscount = loyaltyEval?.rewardDiscount ?? 0;
      const cachedProductById = new Map(getAllCachedProducts().map(p => [p.id, p]));
      const effectiveFreeIds =
        !isOffline && selectedFreeBenefitIds.length > 0
          ? Array.from(
              new Set([
                ...activeMemberBenefits
                  .filter(b => b.benefit_type === 'free_item' && b.stamps_cost === 0)
                  .map(b => b.id),
                ...selectedFreeBenefitIds,
              ])
            )
          : undefined;
      const effectiveRedeemCashbackRequested = !isOffline && redeemCashback;
      const memberBenefitEval = selectedCustomer
        ? computeMemberBenefitsEffect({
            benefits: activeMemberBenefits,
            items: cart.map(i => ({
              productId: i.id.startsWith('custom-') ? null : i.id,
              category: i.id.startsWith('custom-') ? null : cachedProductById.get(i.id)?.category ?? null,
              subtotal: i.subtotal,
            })),
            netAfterManualAndStamp: Math.max(0, netBeforeReward - stampRewardDiscount),
            customerCashbackBalance: selectedCustomer.cashback_balance ?? 0,
            customerStampBalanceAfterStampOps: loyaltyEval?.nextStampBalance ?? selectedCustomer.stamp_balance,
            redeemCashbackRequested: effectiveRedeemCashbackRequested,
            requestedFreeBenefitIds: effectiveFreeIds,
          })
        : null;
      const loyaltyDiscount =
        stampRewardDiscount +
        (memberBenefitEval?.memberDiscountAmount ?? 0) +
        (memberBenefitEval?.cashbackRedeemed ?? 0);
      const netBeforeTax = Math.max(0, Math.round((netBeforeReward - loyaltyDiscount) * 100) / 100);
      const taxCalc = calculateOrderTax({
        netAfterDiscount: netBeforeTax,
        taxEnabled: storeSettings.tax_enabled,
        taxLabel: storeSettings.tax_label,
        taxRatePct: storeSettings.tax_rate_pct,
        taxInclusive: storeSettings.tax_inclusive,
      });
      const finalTotal  = taxCalc.grandTotal;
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
        global_discount_id: selectedGlobalDiscountId ?? null,
        customer_id: selectedCustomer?.id ?? null,
        redeem_loyalty_reward: Boolean(selectedCustomer && redeemLoyaltyReward && loyaltyEval?.canRedeem),
        redeem_cashback: Boolean(selectedCustomer && effectiveRedeemCashbackRequested && (memberBenefitEval?.cashbackRedeemed ?? 0) > 0),
        free_benefit_ids: effectiveFreeIds ?? [],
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
        ...(selectedGlobalDiscountId ? { global_discount_id: selectedGlobalDiscountId } : {}),
        payment_method:   method,
        payment_received: method === 'SPLIT' ? (splitCash || 0) : received,
        change_given,
        split_cash_amount: method === 'SPLIT' ? splitCash : undefined,
        split_qris_amount: method === 'SPLIT' ? splitQris : undefined,
        customer_id: selectedCustomer?.id ?? undefined,
        redeem_loyalty_reward: Boolean(selectedCustomer && redeemLoyaltyReward && loyaltyEval?.canRedeem),
        redeem_cashback: Boolean(selectedCustomer && effectiveRedeemCashbackRequested && (memberBenefitEval?.cashbackRedeemed ?? 0) > 0),
        ...(effectiveFreeIds && effectiveFreeIds.length > 0 ? { free_benefit_ids: effectiveFreeIds } : {}),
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

      const enqueueOfflineCashSale = async (): Promise<boolean> => {
        const effectiveRedeemCashback = 0;
        const effectiveFreeBenefitIds: string[] = [];
        const offlineMemberBenefitEval = selectedCustomer
          ? computeMemberBenefitsEffect({
              benefits: activeMemberBenefits,
              items: cart.map(i => ({
                productId: i.id.startsWith('custom-') ? null : i.id,
                category: i.id.startsWith('custom-') ? null : cachedProductById.get(i.id)?.category ?? null,
                subtotal: i.subtotal,
              })),
              netAfterManualAndStamp: Math.max(0, netBeforeReward - stampRewardDiscount),
              customerCashbackBalance: effectiveRedeemCashback,
              customerStampBalanceAfterStampOps: loyaltyEval?.nextStampBalance ?? selectedCustomer.stamp_balance,
              redeemCashbackRequested: false,
              requestedFreeBenefitIds: effectiveFreeBenefitIds,
            })
          : null;
        const offlineLoyaltyDiscount =
          stampRewardDiscount + (offlineMemberBenefitEval?.memberDiscountAmount ?? 0);
        const offlineNetBeforeTax = Math.max(
          0,
          Math.round((netBeforeReward - offlineLoyaltyDiscount) * 100) / 100
        );
        const offlineTaxCalc = calculateOrderTax({
          netAfterDiscount: offlineNetBeforeTax,
          taxEnabled: storeSettings.tax_enabled,
          taxLabel: storeSettings.tax_label,
          taxRatePct: storeSettings.tax_rate_pct,
          taxInclusive: storeSettings.tax_inclusive,
        });
        const offlineFinalTotal = offlineTaxCalc.grandTotal;
        const offlineChangeGiven = Math.max(0, payload.payment_received - offlineFinalTotal);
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
            change_given: offlineChangeGiven,
            customer_id: payload.customer_id ?? null,
            redeem_loyalty_reward: payload.redeem_loyalty_reward,
            items: payload.items,
          },
          receipt_snapshot: {
            cashier: userNameRef.current || 'Kasir',
            items: receiptItems,
            total: offlineFinalTotal,
            discount,
            payment_received: payload.payment_received,
            change: offlineChangeGiven,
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
              change_given: offlineChangeGiven,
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
            const errMsg =
              sqliteErr instanceof Error
                ? sqliteErr.message
                : String(sqliteErr ?? '');
            const lowerErr = errMsg.toLowerCase();
            const isInfraFallbackAllowed =
              lowerErr.includes('tidak ditemukan di katalog lokal') ||
              lowerErr.includes('belum siap') ||
              lowerErr.includes('unpaired') ||
              lowerErr.includes('ipc') ||
              lowerErr.includes('tidak tersedia') ||
              lowerErr.includes('scope');
            if (!isInfraFallbackAllowed) {
              showToast(`Gagal menyimpan transaksi offline: ${errMsg}`, 'error');
              return false;
            }
            console.warn('offlineCheckoutCash failed, attempting outbox enqueue fallback:', sqliteErr);
            try {
              await idbSaveOfflineSale(entry);
              showToast(
                'Katalog offline belum tersinkron penuh; transaksi disimpan langsung ke antrean offline.',
                'warning'
              );
            } catch (queueErr) {
              const msg =
                queueErr instanceof Error
                  ? queueErr.message
                  : errMsg || 'Penyimpanan offline desktop belum siap.';
              showToast(`Gagal menyimpan transaksi offline: ${msg}`, 'error');
              return false;
            }
          }
        } else {
          try {
            await idbSaveOfflineSale(entry);
          } catch (queueErr) {
            const msg =
              queueErr instanceof Error
                ? queueErr.message
                : 'Penyimpanan antrean offline browser gagal.';
            showToast(`Gagal menyimpan transaksi offline: ${msg}`, 'error');
            return false;
          }
        }
        await reloadOfflineOutbox();
        try { localStorage.removeItem(journalKey); } catch { /* ignore */ }

        const offlineReceipt: WarungReceiptData = {
          type: 'warung',
          transaction_code: offlineCode,
          cashier: entry.receipt_snapshot.cashier,
          items: receiptItems,
          total: offlineFinalTotal,
          discount,
          payment_method: 'CASH',
          payment_received: payload.payment_received,
          change: offlineChangeGiven,
          timestamp: new Date(),
          offline_pending: true,
          customer_name: selectedCustomer?.name ?? null,
          customer_phone: selectedCustomer?.phone ?? null,
          loyalty_reward_discount: 0,
          ...(offlineTaxCalc.taxAmount > 0
            ? {
                tax_label: offlineTaxCalc.taxLabel,
                tax_rate_pct: offlineTaxCalc.taxRatePct,
                tax_inclusive: offlineTaxCalc.taxInclusive,
                tax_base_amount: offlineTaxCalc.taxBaseAmount,
                tax_amount: offlineTaxCalc.taxAmount,
              }
            : {}),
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
        setSelectedCustomer(null);
        setRedeemLoyaltyReward(false);
        setRedeemCashback(false);
        setSelectedFreeBenefitIds([]);
        showToast(
          `Transaksi Tunai (${offlineCode}) disimpan di antrean offline. Sinkronisasi otomatis berjalan saat online.`,
          'warning'
        );
        return true;
      };

      if (isOffline && method === 'CASH') {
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
        reportTransportFailure(networkErr);
        if (method === 'CASH' && isNetworkCheckoutError(networkErr)) {
          await enqueueOfflineCashSale();
          return;
        }
        throw networkErr;
      }
      if (!res.ok) {
        if (res.status === 401) {
          showToast('Sesi Anda telah berakhir. Silakan masuk kembali.', 'warning');
          redirectToSessionExpired();
          return;
        }
        const err = await res.json().catch(() => ({}));
        if (res.status === 400 || res.status === 403 || res.status === 409) {
          try { localStorage.removeItem(journalKey); } catch { /* ignore */ }
        }
        if (Array.isArray(err.items)) {
          const cachedMap = new Map(getAllCachedProducts().map(p => [p.id, p]));
          applyCart(cartRef.current.map(item => {
            const index = payload.items.findIndex(row => 'product_id' in row && row.product_id === item.id);
            const corrected = err.items[index];
            if (!corrected) return item;
            const fresh = cachedMap.get(item.id);
            const nextUnit = Number(corrected.unit_price);
            const reconciledTiers: PricingTier[] | undefined = fresh?.pricing_tiers
              ? fresh.pricing_tiers.map((t, idx) => ({
                  id: t.id ?? `${item.id}-tier-${idx}`,
                  product_id: t.product_id ?? item.id,
                  min_qty: Number(t.min_qty),
                  tier_price: Number(t.tier_price),
                  name: t.name,
                  starts_at: t.starts_at ?? null,
                  expires_at: t.expires_at ?? null,
                }))
              : undefined;
            return {
              ...item,
              price: nextUnit,
              basePrice: fresh ? Number(fresh.sell_price) : item.basePrice,
              pricingTiers: reconciledTiers ?? item.pricingTiers,
              activeDiscount: fresh
                ? fresh.active_discount
                  ? {
                      ...fresh.active_discount,
                      discount_value: Number(fresh.active_discount.discount_value),
                    }
                  : undefined
                : item.activeDiscount,
              subtotal: Math.round(nextUnit * item.qty * 100) / 100,
            };
          }));
          void refreshProductCache(true);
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
        const extracted = extractHttpResponseError(
          res,
          err,
          'Data pembayaran tidak valid. Periksa nominal dan produk.'
        );
        showToast(extracted.message, 'error');
        return;
      }
      const data = await res.json();
      const serverReceipt: WarungReceiptData = { ...data.receipt, timestamp: new Date(data.receipt.timestamp) };
      if (data.status === 'voided') { try { localStorage.removeItem(journalKey); } catch { /* Existing journal safely replays the same sale. */ } showToast('Transaksi ini sudah dibatalkan. Mulai pembayaran kembali.', 'error'); return; }

      if (data.status === 'pending') {
        enteredPendingQris = true;
        pendingQrisLoyaltyRef.current = data.loyalty
          ? { saleId: String(data.saleId), loyalty: data.loyalty }
          : null;
        setPendingQrisSale({ id: data.saleId, transaction_code: data.transaction_code,
          total_amount: serverReceipt.total, original_amount: serverReceipt.total + (serverReceipt.discount || 0),
          discount: serverReceipt.discount, payment_received: serverReceipt.payment_received,
          change_given: serverReceipt.change, split_cash_amount: serverReceipt.split_cash_amount,
          split_qris_amount: serverReceipt.split_qris_amount, items: serverReceipt.items, receipt: serverReceipt });
        return;
      }

      showToast(`Transaksi tersimpan (${data.transaction_code}).`, 'success');
      if (data.loyalty) {
        showLoyaltyOutcomeToast(data.loyalty);
      }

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
      setRedeemCashback(false);
      setSelectedFreeBenefitIds([]);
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
    } catch (err) {
      reportTransportFailure(err);
      showToast('Koneksi bermasalah. Periksa server.', 'error');
    } finally {
      checkoutBusy.current = false;
      setPaying(false);
      void stageCartToDesktop(
        enteredPendingQris ? [] : cartRef.current,
        enteredPendingQris ? 0 : discountRef.current,
        enteredPendingQris
      );
    }
  }, [cart, paying, isOffline, showToast, showLoyaltyOutcomeToast, discount, selectedGlobalDiscountId, selectedCustomer, loyaltyProgram, redeemLoyaltyReward, activeMemberBenefits, redeemCashback, selectedFreeBenefitIds, pendingQrisSale, userId, tenantId, outletId, fetchCashStatus, storeSettings.auto_print_receipt, storeSettings.tax_enabled, storeSettings.tax_label, storeSettings.tax_rate_pct, storeSettings.tax_inclusive, effectivePrintSettings, applyCart, reloadOfflineOutbox, reportTransportFailure, redirectToSessionExpired, stageCartToDesktop]);

  const handleReprint = useCallback(() => {
    if (userRole !== 'owner' && userRole !== 'cashier') return;
    if (lastReceiptRef.current) {
      printReceipt(lastReceiptRef.current, effectivePrintSettings);
    } else {
      showToast('Belum ada transaksi terakhir pada sesi ini.', 'info');
    }
  }, [userRole, effectivePrintSettings, showToast]);

  const handleManualKickDrawer = useCallback(() => {
    if (userRole !== 'owner' && userRole !== 'cashier') return;
    if (isTauriDesktop()) {
      void openCashDrawerIfSupported().then(ok => {
        if (ok) {
          showToast('Laci kasir terbuka.', 'success');
        } else {
          showToast('Gagal membuka laci kasir.', 'error');
        }
      });
      return;
    }
    if (localCupsPrintEnabled && effectivePrintSettings.print_mode === 'cups') {
      fetch('/api/cash-drawer', { method: 'POST' })
        .then(res => {
          if (res.ok) {
            showToast('Laci kasir terbuka.', 'success');
          } else {
            showToast('Gagal membuka laci', 'error');
          }
        })
        .catch(() => showToast('Gagal koneksi ke laci', 'error'));
      return;
    }
    showToast('Fitur buka laci kasir hanya tersedia di aplikasi desktop atau printer thermal lokal.', 'info');
  }, [userRole, localCupsPrintEnabled, effectivePrintSettings.print_mode, showToast]);

  const handleSkipPrintReceipt = useCallback(() => {
    if (pendingPrintReceipt?.kickDrawerOnSkip) {
      if (isTauriDesktop()) {
        void openCashDrawerIfSupported();
      } else if (localCupsPrintEnabled && effectivePrintSettings.print_mode === 'cups') {
        fetch('/api/cash-drawer', { method: 'POST' }).catch(() => {});
      }
    }
    setPendingPrintReceipt(null);
  }, [pendingPrintReceipt, localCupsPrintEnabled, effectivePrintSettings.print_mode]);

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

  const handleOpenKasDetail = useCallback(() => {
    if (!activeSession) return;
    setShowKasDetail(true);
    void fetchCashStatus();
    void fetchCashMovements();
  }, [activeSession, fetchCashStatus, fetchCashMovements]);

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
        if (res.status === 401) {
          redirectToSessionExpired();
          return;
        }
        setCashMoveError(extractHttpResponseError(res, data, 'Gagal mencatat mutasi kas laci.').message);
        return;
      }
      setCashMoveAmountRaw('');
      setCashMoveAmountWarning(null);
      setCashMoveReason('');
      showToast(
        cashMoveType === 'cash_in' ? 'Kas masuk laci berhasil dicatat.' : 'Kas keluar laci berhasil dicatat.',
        'success'
      );
      await Promise.all([fetchCashStatus(), fetchCashMovements()]);
    } catch {
      setCashMoveError('Koneksi ke server terputus saat menyimpan mutasi kas.');
    } finally {
      setCashMoveBusy(false);
    }
  }, [cashMoveBusy, cashMoveAmountRaw, cashMoveReason, cashMoveType, showToast, fetchCashStatus, fetchCashMovements, redirectToSessionExpired]);

  const handleClearCartWithConfirm = useCallback(() => {
    if (cartRef.current.length === 0) return;
    const now = Date.now();
    if (now - lastEscClearAtRef.current <= ESC_CLEAR_CONFIRM_WINDOW_MS) {
      lastEscClearAtRef.current = 0;
      applyCart([]);
      showToast('Keranjang dikosongkan.', 'info');
      return;
    }
    lastEscClearAtRef.current = now;
    showToast('Tekan ESC sekali lagi untuk mengosongkan keranjang.', 'warning', {
      durationMs: ESC_CLEAR_CONFIRM_WINDOW_MS,
    });
  }, [applyCart, showToast]);

  const handleEscape = useCallback(() => {
    if (isScreenLocked) return;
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
    handleClearCartWithConfirm();
  }, [isScreenLocked, isCalculatorOpen, isShortcutsOpen, isAiOpen, handleClearCartWithConfirm]);

  useGlobalHotkeys({
    onF1:     handleF1,
    onF2:     handleF2,
    onF4:     () => {
      if (!activeSession) return;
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
    onF6:     aiAssistantEnabled && isOwnerRole(userRole) ? () => setIsAiOpen(prev => !prev) : undefined,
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
  const stampRewardDiscount = loyaltyPreview?.rewardDiscount ?? 0;
  const memberBenefitsPreview = useMemo(() => {
    if (!selectedCustomer) return null;
    const cachedMap = new Map(getAllCachedProducts().map(p => [p.id, p]));
    const effectiveFreeIds =
      !isOffline && selectedFreeBenefitIds.length > 0
        ? Array.from(
            new Set([
              ...activeMemberBenefits
                .filter(b => b.benefit_type === 'free_item' && b.stamps_cost === 0)
                .map(b => b.id),
              ...selectedFreeBenefitIds,
            ])
          )
        : undefined;
    return computeMemberBenefitsEffect({
      benefits: activeMemberBenefits,
      items: cart.map(i => ({
        productId: i.id.startsWith('custom-') ? null : i.id,
        category: i.id.startsWith('custom-') ? null : cachedMap.get(i.id)?.category ?? null,
        subtotal: i.subtotal,
      })),
      netAfterManualAndStamp: Math.max(0, netBeforeLoyaltyReward - stampRewardDiscount),
      customerCashbackBalance: selectedCustomer.cashback_balance ?? 0,
      customerStampBalanceAfterStampOps:
        loyaltyPreview?.nextStampBalance ?? selectedCustomer.stamp_balance,
      redeemCashbackRequested: !isOffline && redeemCashback,
      requestedFreeBenefitIds: effectiveFreeIds,
    });
  }, [
    selectedCustomer,
    activeMemberBenefits,
    cart,
    netBeforeLoyaltyReward,
    stampRewardDiscount,
    loyaltyPreview,
    isOffline,
    redeemCashback,
    selectedFreeBenefitIds,
  ]);
  const loyaltyRewardDiscount =
    stampRewardDiscount +
    (memberBenefitsPreview?.memberDiscountAmount ?? 0) +
    (memberBenefitsPreview?.cashbackRedeemed ?? 0);
  const netBeforeTax = Math.max(0, netBeforeLoyaltyReward - loyaltyRewardDiscount);
  const taxSummary = useMemo(
    () =>
      calculateOrderTax({
        netAfterDiscount: netBeforeTax,
        taxEnabled: storeSettings.tax_enabled,
        taxLabel: storeSettings.tax_label,
        taxRatePct: storeSettings.tax_rate_pct,
        taxInclusive: storeSettings.tax_inclusive,
      }),
    [
      netBeforeTax,
      storeSettings.tax_enabled,
      storeSettings.tax_label,
      storeSettings.tax_rate_pct,
      storeSettings.tax_inclusive,
    ]
  );
  const grandTotal = taxSummary.grandTotal;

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
      aiAssistantEnabled={aiAssistantEnabled}
      onToggleAi={aiAssistantEnabled ? () => setIsAiOpen(prev => !prev) : undefined}
      isShortcutsOpen={isShortcutsOpen}
      onToggleShortcuts={() => setIsShortcutsOpen(prev => !prev)}
      isCalculatorOpen={isCalculatorOpen}
      onToggleCalculator={() => setIsCalculatorOpen(prev => !prev)}
      onOpenShiftHistory={() => setIsShiftHistoryOpen(true)}
      onOpenCashDrawerStatus={
        (isOwnerRole(userRole) || userRole === 'cashier') && activeSession
          ? handleOpenKasDetail
          : undefined
      }
      onCancel={handleClearCartWithConfirm}
      onRefreshData={() => void handleDirectOnlineSync()}
      onOpenStockTrends={
        isManagementRole(userRole)
          ? () => {
              setAdminInitialTab('stock-trends');
              handleModeChange('admin');
            }
          : undefined
      }
      pendingOutboxCount={offlineOutbox.filter(e => e.status === 'queued' || e.status === 'conflict').length}
      refreshingData={refreshingKasir || syncingOutbox}
      onOpenOfflinePos={
        desktopRuntime && (isOwnerRole(userRole) || userRole === 'cashier')
          ? () => void handleSwitchToOfflinePos()
          : undefined
      }
      onLockScreen={
        mode === 'warung' && (isOwnerRole(userRole) || userRole === 'cashier') && !isOffline && !pendingQrisSale
          ? lockCashierScreen
          : undefined
      }
      isServerOffline={serverUnreachable}
      outlets={outlets}
      activeOutletId={outletId}
      switchingOutlet={switchingOutlet}
      onSwitchOutlet={id => void handleSwitchOutlet(id)}
    >
      {/* Warning Alert Banner & Onboarding */}
      <div className="flex-1 flex flex-col gap-3 overflow-hidden h-full">
        {isOwnerRole(userRole) && mode === 'warung' && (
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

        {mode === 'warung' && sessionLoadError && (
          <div
            id="session-load-error-banner"
            role="alert"
            className="px-3.5 py-2.5 rounded-xl border border-error/30 bg-error-container text-on-error-container flex flex-wrap items-center justify-between gap-2 text-xs shrink-0"
          >
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle size={15} className="shrink-0" aria-hidden="true" />
              <span className="font-medium leading-snug">{sessionLoadError}</span>
            </div>
            <button
              type="button"
              disabled={checkingSession}
              onClick={() => void fetchActiveSession()}
              className="px-3 py-1.5 rounded-lg bg-surface-container-lowest/90 hover:bg-surface-container-lowest text-on-surface border border-outline-variant text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0 disabled:opacity-50"
            >
              <RefreshCw size={12} className={checkingSession ? 'animate-spin' : ''} aria-hidden="true" />
              <span>Muat Ulang</span>
            </button>
          </div>
        )}

        {(isOffline || (mode === 'warung' && offlineOutbox.length > 0)) && (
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
                  ? serverUnreachable && desktopRuntime
                    ? 'Server tidak terjangkau — otomatis pindah ke Kasir Offline atau klik tombol untuk pindah sekarang.'
                    : `Mode offline aktif.${offlineOutbox.length > 0 ? ` ${offlineOutbox.length} transaksi tunai menunggu sinkronisasi.` : ' Transaksi Tunai akan disimpan lokal.'}`
                  : offlineOutbox.some(e => e.status === 'conflict')
                  ? `${offlineOutbox.filter(e => e.status === 'conflict').length} transaksi offline perlu penyelesaian konflik.`
                  : `${offlineOutbox.length} transaksi offline menunggu sinkronisasi ke server.`}
              </span>
            </div>
            {(offlineOutbox.length > 0 || (isOffline && desktopRuntime)) && (
              <div className="flex items-center gap-1.5 shrink-0">
                {isOffline && desktopRuntime && (
                  <button
                    id="btn-banner-open-offline-pos"
                    type="button"
                    onClick={() => void handleSwitchToOfflinePos()}
                    className="px-2.5 py-1 rounded-lg bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <CloudOff size={12} aria-hidden="true" />
                    <span>Buka Mode Offline</span>
                  </button>
                )}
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
                {offlineOutbox.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowOutboxModal(true)}
                    className="px-2.5 py-1 rounded-lg bg-surface-container-lowest/90 hover:bg-surface-container-lowest text-on-surface border border-outline-variant text-xs font-semibold cursor-pointer"
                  >
                    Lihat Antrean ({offlineOutbox.length})
                  </button>
                )}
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
          open={Boolean(showKasDetail && activeSession)}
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
          {!cashStatus ? (
            <div role="status" className="py-10 flex items-center justify-center gap-2 text-xs text-on-surface-variant">
              <Loader2 size={18} className="animate-spin" aria-hidden="true" />
              <span>Memuat status kas laci...</span>
            </div>
          ) : (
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
                        <span className="text-on-surface-variant">Biaya operasional tunai laci</span>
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
                    onChange={e => {
                      const res = sanitizeNumericFieldInput(e.target.value, {
                        kind: 'currency',
                        previousValue: cashMoveAmountRaw,
                      });
                      setCashMoveAmountRaw(res.digits);
                      setCashMoveAmountWarning(res.warning);
                      if (res.warning) showToast(res.warning, 'info');
                    }}
                    className={`w-full bg-surface-container-lowest border rounded-lg pl-9 pr-3 py-2 text-xs font-mono font-semibold text-on-surface focus:border-primary outline-none ${
                      cashMoveAmountWarning ? 'border-warning' : 'border-outline-variant'
                    }`}
                    disabled={cashMoveBusy}
                  />
                </div>
                {cashMoveAmountWarning && (
                  <p role="status" className="text-[11px] text-warning">{cashMoveAmountWarning}</p>
                )}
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
          {userRole === '' ? (
            <div
              id="pos-role-loading-shell"
              role="status"
              aria-live="polite"
              className="flex-1 flex flex-col items-center justify-center gap-2 rounded-xl border border-outline-variant bg-surface-container-lowest p-6 text-xs text-on-surface-variant"
            >
              <RefreshCw size={18} className="animate-spin text-on-surface-variant" aria-hidden="true" />
              <span>Memuat ruang kerja...</span>
            </div>
          ) : userRole === 'warehouse' || mode === 'warehouse' ? (
            <WarehouseStockView
              key={outletId || 'warehouse-default'}
              outletId={outletId}
              outletName={outlets.find(o => o.id === outletId)?.name || storeSettings.store_name}
              scannedBarcode={scannedBarcode}
            />
          ) : mode === 'warung' ? (
        <>
          {effectiveLayoutMode === 'catalog' ? (
            <CatalogPosView
              items={cart}
              heldCarts={heldCarts}
              activeDiscounts={activeDiscounts}
              layoutMode={effectiveLayoutMode}
              onLayoutModeChange={handleLayoutModeChange}
              onScan={handleScan}
              onDecrementProduct={handleDecrementProductById}
              onHoldCart={handleHoldCurrentCart}
              onRestoreHeldCart={handleRestoreHeldCart}
              onDeleteHeldCart={handleDeleteHeldCart}
              onAddManualItem={handleAddManualItem}
              onSavedNewProduct={handleQuickAddSaved}
              isOffline={isOffline}
            />
          ) : (
            <CartTable
              items={cart}
              heldCarts={heldCarts}
              layoutMode={effectiveLayoutMode}
              onLayoutModeChange={handleLayoutModeChange}
              onHoldCart={handleHoldCurrentCart}
              onRestoreHeldCart={handleRestoreHeldCart}
              onDeleteHeldCart={handleDeleteHeldCart}
              onScan={handleScan}
              onAddCatalogItemWithQty={handleAddCatalogItemWithQty}
              onRemove={handleRemove}
              onBulkRemove={handleBulkRemove}
              onChangeQty={handleChangeQty}
              onAddManualItem={handleAddManualItem}
              onSavedNewProduct={handleQuickAddSaved}
              isOffline={isOffline}
            />
          )}

          {/* Desktop/Tablet Split Payment Panel (Stacked with Compact Order List in Catalog mode) */}
          <div
            className={`pos-desktop-only pos-payment-desktop-slot${
              effectiveLayoutMode === 'catalog' ? ' pos-payment-desktop-slot--catalog' : ''
            }`}
          >
            {effectiveLayoutMode === 'catalog' && (
              <section
                id="catalog-order-cart-panel"
                aria-label="Keranjang Pesanan"
                className="pos-catalog-cart-card"
              >
                <div className="px-3 py-2 border-b border-outline-variant bg-surface-container-low flex items-center justify-between gap-2 shrink-0">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <ShoppingCart size={14} className="text-on-surface-variant shrink-0" aria-hidden="true" />
                    <h2 className="text-xs font-semibold text-on-surface truncate">
                      Keranjang Pesanan ({cart.reduce((s, i) => s + i.qty, 0)})
                    </h2>
                  </div>
                  {cart.length > 0 && (
                    <button
                      type="button"
                      onClick={() => applyCart([])}
                      className="text-[0.6875rem] font-semibold text-error hover:underline cursor-pointer shrink-0"
                    >
                      Kosongkan
                    </button>
                  )}
                </div>
                <div className="flex-1 overflow-y-auto divide-y divide-outline-variant/40">
                  {cart.length === 0 ? (
                    <div className="h-full flex items-center justify-center p-4 text-xs text-on-surface-variant text-center">
                      Ketuk kartu produk untuk menambahkan pesanan
                    </div>
                  ) : (
                    cart.map(item => {
                      const hasCap = typeof item.maxStock === 'number';
                      const atMax = hasCap && item.qty >= (item.maxStock as number);
                      return (
                        <div key={item.id} className="px-3 py-2 flex items-center justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-semibold text-on-surface truncate" title={item.name}>
                              {item.name}
                            </p>
                            <p className="font-mono text-[0.6875rem] text-on-surface-variant tabular-nums">
                              Rp {item.price.toLocaleString('id-ID')}
                            </p>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              aria-label={item.qty <= 1 ? `Hapus ${item.name}` : `Kurangi ${item.name}`}
                              onClick={() => {
                                if (item.qty <= 1) handleRemove(item.id);
                                else handleChangeQty(item.id, item.qty - 1);
                              }}
                              className="w-7 h-7 min-w-[28px] min-h-[28px] rounded-md border border-outline-variant bg-surface-container-low hover:bg-surface-container-high flex items-center justify-center text-on-surface cursor-pointer"
                            >
                              {item.qty <= 1 ? <Trash2 size={12} className="text-error" aria-hidden="true" /> : <Minus size={12} aria-hidden="true" />}
                            </button>
                            <CartQtyInput
                              id={`input-qty-catalog-${item.id}`}
                              itemId={item.id}
                              itemName={item.name}
                              qty={item.qty}
                              maxStock={typeof item.maxStock === 'number' ? item.maxStock : undefined}
                              size="md"
                              onChangeQty={handleChangeQty}
                              onWarning={msg => showToast(msg, 'warning')}
                            />
                            <button
                              type="button"
                              aria-label={`Tambah ${item.name}`}
                              disabled={atMax}
                              onClick={() => handleChangeQty(item.id, item.qty + 1)}
                              className="w-7 h-7 min-w-[28px] min-h-[28px] rounded-md border border-outline-variant bg-surface-container-low hover:bg-surface-container-high flex items-center justify-center text-on-surface cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                            >
                              <Plus size={12} aria-hidden="true" />
                            </button>
                          </div>
                          <span className="font-mono text-xs font-semibold tabular-nums text-on-surface text-right w-[4.5rem] shrink-0">
                            Rp {item.subtotal.toLocaleString('id-ID')}
                          </span>
                        </div>
                      );
                    })
                  )}
                </div>
              </section>
            )}

            <div className={effectiveLayoutMode === 'catalog' ? 'pos-catalog-payment-stack' : 'h-full'}>
              {!isPaymentDrawerOpen && (
                <PaymentPanel
                  warungTotal={cartSubtotal}
                  discount={discount}
                  onDiscountChange={handleDiscountChange}
                  grandTotal={grandTotal}
                  onPay={handleCheckout}
                  paying={paying}
                  isOffline={isOffline}
                  activeDiscounts={activeDiscounts}
                  appliedGlobalDiscountId={selectedGlobalDiscountId}
                  onSelectGlobalDiscount={handleSelectGlobalDiscount}
                  loyaltyProgram={loyaltyProgram}
                  selectedCustomer={selectedCustomer}
                  onSelectCustomer={handleSelectCustomer}
                  redeemLoyaltyReward={redeemLoyaltyReward}
                  onRedeemLoyaltyRewardChange={setRedeemLoyaltyReward}
                  loyaltyRewardDiscount={loyaltyRewardDiscount}
                  stampRewardDiscount={stampRewardDiscount}
                  activeMemberBenefits={activeMemberBenefits}
                  redeemCashback={redeemCashback}
                  onRedeemCashbackChange={setRedeemCashback}
                  selectedFreeBenefitIds={selectedFreeBenefitIds}
                  onToggleFreeBenefit={handleToggleFreeBenefit}
                  memberBenefitSummary={memberBenefitsPreview}
                  taxSummary={taxSummary}
                  onToast={showToast}
                  shortcutsEnabled
                />
              )}
            </div>
          </div>

          {/* Compact Payment Panel Drawer */}
          {isPaymentDrawerOpen && (
            <PaymentPanel
              warungTotal={cartSubtotal}
              discount={discount}
              onDiscountChange={handleDiscountChange}
              grandTotal={grandTotal}
              onPay={(method, received, splitCash, splitQris) => {
                setIsPaymentDrawerOpen(false);
                handleCheckout(method, received, splitCash, splitQris);
              }}
              paying={paying}
              isOffline={isOffline}
              activeDiscounts={activeDiscounts}
              appliedGlobalDiscountId={selectedGlobalDiscountId}
              onSelectGlobalDiscount={handleSelectGlobalDiscount}
              loyaltyProgram={loyaltyProgram}
              selectedCustomer={selectedCustomer}
              onSelectCustomer={handleSelectCustomer}
              redeemLoyaltyReward={redeemLoyaltyReward}
              onRedeemLoyaltyRewardChange={setRedeemLoyaltyReward}
              loyaltyRewardDiscount={loyaltyRewardDiscount}
              stampRewardDiscount={stampRewardDiscount}
              activeMemberBenefits={activeMemberBenefits}
              redeemCashback={redeemCashback}
              onRedeemCashbackChange={setRedeemCashback}
              selectedFreeBenefitIds={selectedFreeBenefitIds}
              onToggleFreeBenefit={handleToggleFreeBenefit}
              memberBenefitSummary={memberBenefitsPreview}
              taxSummary={taxSummary}
              onToast={showToast}
              isMobileDrawer
              onCloseMobileDrawer={() => setIsPaymentDrawerOpen(false)}
              shortcutsEnabled={isPaymentDrawerOpen}
            />
          )}

          {/* Compact Sticky Checkout Action Bar (Safe-Area & Virtual Keyboard Aware) */}
          {mode === 'warung' && cart.length > 0 && (
            <div className="pos-compact-only pos-mobile-checkout-bar fixed left-0 right-0 z-30 py-2.5 bg-surface-container-lowest border-t border-outline-variant flex items-center justify-between gap-3">
              {effectiveLayoutMode === 'catalog' ? (
                <button
                  type="button"
                  onClick={() => setShowCatalogCartSheet(true)}
                  className="flex flex-col min-w-0 text-left cursor-pointer"
                  aria-label="Lihat dan ubah keranjang pesanan"
                >
                  <span className="text-xs font-medium text-accent-text underline underline-offset-2">
                    {cart.reduce((s, i) => s + i.qty, 0)} item · Lihat keranjang
                  </span>
                  <span className="font-mono font-bold text-base text-on-surface whitespace-nowrap shrink-0 tabular-nums">
                    Rp {grandTotal.toLocaleString('id-ID')}
                  </span>
                </button>
              ) : (
                <div className="flex flex-col min-w-0">
                  <span className="text-xs font-medium text-on-surface-variant">
                    {cart.reduce((s, i) => s + i.qty, 0)} item di keranjang
                  </span>
                  <span className="font-mono font-bold text-base text-on-surface whitespace-nowrap shrink-0 tabular-nums">
                    Rp {grandTotal.toLocaleString('id-ID')}
                  </span>
                </div>
              )}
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

          {/* Mobile Catalog Cart Review Sheet */}
          <ModalDialog
            id="catalog-cart-sheet-dialog"
            open={showCatalogCartSheet && effectiveLayoutMode === 'catalog'}
            onClose={() => setShowCatalogCartSheet(false)}
            title={`Keranjang Pesanan (${cart.reduce((s, i) => s + i.qty, 0)})`}
            icon={<ShoppingCart size={18} aria-hidden="true" />}
            maxWidth="28rem"
            footer={
              <>
                <button
                  type="button"
                  onClick={() => {
                    applyCart([]);
                    setShowCatalogCartSheet(false);
                  }}
                  className="px-3.5 py-2 rounded-lg bg-error-container/60 text-on-error-container border border-error/25 text-xs font-semibold cursor-pointer"
                >
                  Kosongkan
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowCatalogCartSheet(false);
                    setIsPaymentDrawerOpen(true);
                  }}
                  disabled={cart.length === 0}
                  className="px-4 py-2 rounded-lg bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  Lanjut Bayar (Rp {grandTotal.toLocaleString('id-ID')})
                </button>
              </>
            }
          >
            {cart.length === 0 ? (
              <p className="text-xs text-on-surface-variant text-center py-6">Keranjang kosong.</p>
            ) : (
              <div className="flex flex-col divide-y divide-outline-variant/40">
                {cart.map(item => (
                  <div key={item.id} className="py-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-on-surface truncate">{item.name}</p>
                      <p className="font-mono text-[0.6875rem] text-on-surface-variant tabular-nums">
                        Rp {item.price.toLocaleString('id-ID')}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        aria-label={item.qty <= 1 ? `Hapus ${item.name}` : `Kurangi ${item.name}`}
                        onClick={() => {
                          if (item.qty <= 1) handleRemove(item.id);
                          else handleChangeQty(item.id, item.qty - 1);
                        }}
                        className="w-8 h-8 rounded-md border border-outline-variant bg-surface-container-low flex items-center justify-center cursor-pointer"
                      >
                        {item.qty <= 1 ? <Trash2 size={13} className="text-error" aria-hidden="true" /> : <Minus size={13} aria-hidden="true" />}
                      </button>
                      <CartQtyInput
                        id={`input-qty-catalog-sheet-${item.id}`}
                        itemId={item.id}
                        itemName={item.name}
                        qty={item.qty}
                        maxStock={typeof item.maxStock === 'number' ? item.maxStock : undefined}
                        size="md"
                        onChangeQty={handleChangeQty}
                        onWarning={msg => showToast(msg, 'warning')}
                      />
                      <button
                        type="button"
                        aria-label={`Tambah ${item.name}`}
                        onClick={() => handleChangeQty(item.id, item.qty + 1)}
                        className="w-8 h-8 rounded-md border border-outline-variant bg-surface-container-low flex items-center justify-center cursor-pointer"
                      >
                        <Plus size={13} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </ModalDialog>
        </>

      ) : (
        <AdminWorkspace
          onToast={showToast}
          scannedBarcode={scannedBarcode}
          initialTab={adminInitialTab}
          userRole={userRole}
          tenantId={tenantId}
          outletId={outletId}
          onSwitchOutlet={id => void handleSwitchOutlet(id)}
          onOutletsChanged={() => void refreshOutlets()}
          refreshSignal={adminRefreshSignal}
          localCupsPrintEnabled={localCupsPrintEnabled}
        />
      )}
        </div>

      </div>

      {pendingQrisSale && (
        <QrisPaymentModal
          sale={pendingQrisSale}
          onSuccess={() => {
            showToast('Pembayaran QRIS diterima.', 'success');
            if (
              pendingQrisLoyaltyRef.current &&
              pendingQrisLoyaltyRef.current.saleId === String(pendingQrisSale.id)
            ) {
              showLoyaltyOutcomeToast(pendingQrisLoyaltyRef.current.loyalty);
            }
            pendingQrisLoyaltyRef.current = null;
            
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
            setRedeemCashback(false);
            setSelectedFreeBenefitIds([]);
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
        (isOwnerRole(userRole) || userRole === 'cashier') &&
        !checkingSession &&
        !sessionLoadError &&
        !activeSession && (
        <CashSessionModal
          mode="open"
          onSuccess={(session) => {
            setLogoutAfterShiftClose(false);
            setActiveSession(session);
            fetchCashStatus();
            if (!isOffline && offlineOutboxRef.current.some(e => e.status === 'queued')) {
              void syncOfflineOutbox();
            }
          }}
          onLogout={handleLogoutFromSessionModal}
          onSwitchToAdmin={
            isOwnerRole(userRole)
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
          onSwitchToAdmin={
            isManagementRole(userRole)
              ? () => {
                  setLogoutAfterShiftClose(false);
                  setActiveSession(null);
                  setShowCloseSessionModal(false);
                  setCashStatus(null);
                  handleModeChange('admin');
                }
              : undefined
          }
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

      {aiAssistantEnabled && (
        <AIAssistant userRole={userRole} isOpen={isAiOpen} onClose={() => setIsAiOpen(false)} />
      )}

      <KeyboardShortcutsModal
        isOpen={isShortcutsOpen}
        onClose={() => setIsShortcutsOpen(false)}
        aiAssistantEnabled={aiAssistantEnabled}
        localCupsPrintEnabled={localCupsPrintEnabled}
        desktopRuntime={desktopRuntime}
      />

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
        open={(isManagementRole(userRole) || userRole === 'warehouse') && showExpiryModal && expiringItems.length > 0}
        items={expiringItems}
        isOwner={isManagementRole(userRole)}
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
          isManagementRole(userRole)
            ? () => {
                setAdminInitialTab('products');
                handleModeChange('admin');
              }
            : undefined
        }
      />

      {/* Proactive Low-Stock Alert Popup (Owner & Admin Toko; Warehouse manages inside WarehouseStockView) */}
      <LowStockAlertModal
        open={showLowStockModal && !showExpiryModal && lowStockAlertItems.length > 0}
        items={lowStockAlertItems}
        isOwner={isManagementRole(userRole)}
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
          isManagementRole(userRole)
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
              const isDeadLetter = entry.status === 'dead_letter';
              const isSyncing = entry.status === 'syncing';
              const canDelete = isManagementRole(userRole) && (isConflict || isDeadLetter);
              const statusLabel = isConflict
                ? describeOutboxConflictCode(entry.conflict_code)
                : isDeadLetter
                  ? 'Gagal Permanen'
                  : isSyncing
                    ? 'Sedang Sinkron'
                    : 'Menunggu Sinkron';
              return (
                <div
                  key={entry.checkout_key}
                  className={`p-3.5 rounded-xl border flex flex-col gap-2 ${
                    isConflict || isDeadLetter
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
                            isConflict || isDeadLetter
                              ? 'bg-error-container text-on-error-container border-error/30'
                              : 'bg-warning-container text-on-warning-container border-warning/30'
                          }`}
                        >
                          {statusLabel}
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
                    {canDelete && (
                      <button
                        type="button"
                        disabled={deletingOutboxEntry}
                        onClick={() => setOutboxDeleteTarget(entry)}
                        className="px-3 py-1.5 rounded-lg bg-error-container/60 hover:bg-error-container text-on-error-container border border-error/25 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        <Trash2 size={12} aria-hidden="true" />
                        <span>Hapus dari Antrean</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </ModalDialog>

      <ConfirmDialog
        id="offline-outbox-delete-confirm-dialog"
        open={Boolean(outboxDeleteTarget)}
        title="Hapus Transaksi dari Antrean Offline?"
        description={
          outboxDeleteTarget
            ? `Transaksi ${outboxDeleteTarget.offline_receipt_code} sebesar Rp ${outboxDeleteTarget.receipt_snapshot.total.toLocaleString('id-ID')} akan dihapus permanen dari antrean offline perangkat ini dan tidak akan disinkronkan ke server.`
            : ''
        }
        confirmLabel="Hapus Permanen"
        tone="danger"
        busy={deletingOutboxEntry}
        onConfirm={handleConfirmDiscardOutboxEntry}
        onCancel={() => setOutboxDeleteTarget(null)}
      />

      {/* Post-Checkout Receipt Print & 1-Click WhatsApp Digital Receipt Modal */}
      <ModalDialog
        id="print-receipt-confirm-dialog"
        open={Boolean(pendingPrintReceipt)}
        onClose={handleSkipPrintReceipt}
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
              onClick={handleSkipPrintReceipt}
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
                <div className="rounded-lg border border-success/30 bg-success-container/40 px-3 py-2.5 text-xs flex flex-col gap-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="font-semibold text-on-surface min-w-0 truncate"
                      title={`Stempel ${pendingPrintReceipt.receipt.customer_name || 'Member'}`}
                    >
                      Member: {pendingPrintReceipt.receipt.customer_name || 'Member'}
                    </span>
                    <span className="font-mono font-bold text-success tabular-nums shrink-0">
                      {pendingPrintReceipt.receipt.loyalty_stamp_balance}/
                      {pendingPrintReceipt.receipt.loyalty_stamps_target} stempel
                    </span>
                  </div>
                  {(pendingPrintReceipt.receipt.loyalty_stamps_earned ?? 0) > 0 && (
                    <span className="text-[0.6875rem] font-medium text-success">
                      {typeof pendingPrintReceipt.receipt.loyalty_total_visits === 'number' &&
                        pendingPrintReceipt.receipt.loyalty_total_visits > 0 && (
                          <>Pembelian ke-{pendingPrintReceipt.receipt.loyalty_total_visits} · </>
                        )}
                      +{pendingPrintReceipt.receipt.loyalty_stamps_earned} stempel bertambah dari pembelian ini
                      {pendingPrintReceipt.receipt.loyalty_stamp_balance >=
                      pendingPrintReceipt.receipt.loyalty_stamps_target
                        ? ' — Target tercapai, siap tukar hadiah!'
                        : '.'}
                    </span>
                  )}
                  {!(pendingPrintReceipt.receipt.loyalty_stamps_earned ?? 0) &&
                    typeof pendingPrintReceipt.receipt.loyalty_total_visits === 'number' &&
                    pendingPrintReceipt.receipt.loyalty_total_visits > 0 && (
                      <span className="text-[0.6875rem] font-medium text-on-surface-variant">
                        Pembelian ke-{pendingPrintReceipt.receipt.loyalty_total_visits}
                      </span>
                    )}
                  {Array.isArray(pendingPrintReceipt.receipt.loyalty_free_items) &&
                    pendingPrintReceipt.receipt.loyalty_free_items.length > 0 && (
                      <span className="text-[0.6875rem] font-medium text-success">
                        Bonus gratis:{' '}
                        {pendingPrintReceipt.receipt.loyalty_free_items
                          .map(fi => `${fi.qty}x ${fi.product_name}`)
                          .join(', ')}
                      </span>
                    )}
                  {(pendingPrintReceipt.receipt.loyalty_stamps_redeemed ?? 0) > 0 && (
                    <span className="text-[0.6875rem] font-medium text-on-surface-variant">
                      Ditukar {pendingPrintReceipt.receipt.loyalty_stamps_redeemed} stempel pada transaksi ini.
                    </span>
                  )}
                  {((pendingPrintReceipt.receipt.loyalty_member_discount ?? 0) > 0 ||
                    (pendingPrintReceipt.receipt.loyalty_cashback_redeemed ?? 0) > 0 ||
                    (pendingPrintReceipt.receipt.loyalty_cashback_earned ?? 0) > 0) && (
                    <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[0.6875rem] font-mono text-on-surface pt-1 border-t border-success/20">
                      {(pendingPrintReceipt.receipt.loyalty_member_discount ?? 0) > 0 && (
                        <span>
                          Diskon member: -Rp{' '}
                          {Math.round(pendingPrintReceipt.receipt.loyalty_member_discount!).toLocaleString('id-ID')}
                        </span>
                      )}
                      {(pendingPrintReceipt.receipt.loyalty_cashback_redeemed ?? 0) > 0 && (
                        <span>
                          Pakai cashback: -Rp{' '}
                          {Math.round(pendingPrintReceipt.receipt.loyalty_cashback_redeemed!).toLocaleString('id-ID')}
                        </span>
                      )}
                      {(pendingPrintReceipt.receipt.loyalty_cashback_earned ?? 0) > 0 && (
                        <span className="text-success font-semibold">
                          Cashback: +Rp{' '}
                          {Math.round(pendingPrintReceipt.receipt.loyalty_cashback_earned!).toLocaleString('id-ID')}
                        </span>
                      )}
                      {typeof pendingPrintReceipt.receipt.loyalty_cashback_balance === 'number' && (
                        <span className="text-on-surface-variant">
                          Saldo: Rp {Math.round(pendingPrintReceipt.receipt.loyalty_cashback_balance).toLocaleString('id-ID')}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              )}

            <WhatsAppReceiptActions
              key={pendingPrintReceipt.receipt.transaction_code}
              receipt={pendingPrintReceipt.receipt}
              store={storeSettings}
              onToast={showToast}
            />

            <p className="text-[0.6875rem] text-on-surface-variant">
              Anda dapat mengaktifkan cetak struk otomatis di Pengaturan Toko, atau mengirim ulang lewat Alat → Riwayat Transaksi, atau tekan F10 untuk cetak ulang struk terakhir.
            </p>
          </div>
        )}
      </ModalDialog>
      <CashierLockOverlay
        open={isScreenLocked && (isOwnerRole(userRole) || userRole === 'cashier')}
        userName={userName || 'Kasir'}
        userRoleLabel={isOwnerRole(userRole) ? 'Pemilik' : 'Kasir'}
        isOffline={isOffline}
        canForceLogout={!(userRole === 'cashier' && Boolean(activeSession))}
        onUnlock={unlockCashierScreen}
        onForceLogout={() => {
          window.dispatchEvent(
            new CustomEvent('fahinex-request-logout', { detail: { bypassShiftGuard: false } })
          );
        }}
      />
    </AppShell>
  );
}
