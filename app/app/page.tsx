"use client";

import { useDeferredEffect } from '@/lib/useDeferredEffect';
import type { CashSession, Discount } from '@/types/api';
import React, { useState, useCallback, useEffect, useRef } from 'react';
import AppShell from '@/components/layout/AppShell';
import { Banknote, AlertTriangle, X } from 'lucide-react';

import CartTable from '@/components/pos/CartTable';
import PaymentPanel from '@/components/pos/PaymentPanel';
import AdminWorkspace from '@/components/pos/AdminWorkspace';
import { useGlobalHotkeys } from '@/lib/keyboard/useGlobalHotkeys';
import { printReceipt, type WarungReceiptData } from '@/lib/print/receipt';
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
import { refreshProductCache } from '@/lib/cache/product-cache';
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
import { useToast } from '@/components/ui/ToastProvider';
import { useStoreSettings } from '@/components/providers/StoreSettingsProvider';
import OnboardingChecklist from '@/components/pos/OnboardingChecklist';
import QrisPaymentModal from '@/components/pos/QrisPaymentModal';
import CashSessionModal from '@/components/pos/CashSessionModal';
import AIAssistant from '@/components/pos/AIAssistant';
import QuickAddProductModal from '@/components/pos/QuickAddProductModal';
import KeyboardShortcutsModal from '@/components/pos/KeyboardShortcutsModal';
import CalculatorModal from '@/components/pos/CalculatorModal';
import ShiftSalesModal from '@/components/pos/ShiftSalesModal';

export default function PosDashboard() {
  const [mode, setMode]     = useState<PosMode>('warung');
  const [cart, setCart]     = useState<CartItem[]>([]);
  const cartRef             = useRef<CartItem[]>([]);
  const [discount, setDiscount] = useState<number>(0);

  const applyCart = useCallback((next: CartItem[]) => {
    cartRef.current = next;
    setCart(next);
  }, []);

  useEffect(() => {
    cartRef.current = cart;
  }, [cart]);
  const [activeDiscounts, setActiveDiscounts] = useState<Discount[]>([]);
  const { showToast } = useToast();
  const { settings: storeSettings, updateSettings } = useStoreSettings();
  const [adminInitialTab, setAdminInitialTab] = useState<'products' | 'settings'>('products');
  const [hasCatalogProducts, setHasCatalogProducts] = useState(true);
  const [pendingPrintReceipt, setPendingPrintReceipt] = useState<{
    receipt: WarungReceiptData;
    kickDrawerOnSkip: boolean;
  } | null>(null);

  const fetchActiveDiscounts = useCallback(async () => {
    try {
      const res = await fetch('/api/discounts?active=true');
      if (res.ok) {
        const data = await res.json();
        setActiveDiscounts(data.items || []);
      }
    } catch (err) {
      console.error('Error fetching active discounts:', err);
    }
  }, []);

  useDeferredEffect(() => {
    if (mode === 'warung') {
      fetchActiveDiscounts();
    }
  }, [mode, fetchActiveDiscounts]);

  // Reset discount when cart is empty
  useDeferredEffect(() => {
    if (cart.length === 0) {
      setDiscount(0);
    }
  }, [cart.length]);

  const [paying, setPaying] = useState(false);
  const [userRole, setUserRole] = useState<string>('');
  const [userId, setUserId] = useState('');
  const draftReady = useRef(false);
  const checkoutBusy = useRef(false);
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

  const [rebalanceStatus, setRebalanceStatus] = useState<{
    status: 'healthy' | 'warning' | 'critical';
    ppob_enabled?: boolean;
    alerts: string[];
    recommendations: string[];
    current_cash?: number;
    current_float?: number;
    total_liquidity?: number;
  } | null>(null);
  const [showKasDetail, setShowKasDetail] = useState(false);
  const [rebalanceAlertDismissed, setRebalanceAlertDismissed] = useState(false);
  const [isAiOpen, setIsAiOpen] = useState(false);
  const [isShortcutsOpen, setIsShortcutsOpen] = useState(false);
  const [isCalculatorOpen, setIsCalculatorOpen] = useState(false);
  const [isShiftHistoryOpen, setIsShiftHistoryOpen] = useState(false);
  const [isPaymentDrawerOpen, setIsPaymentDrawerOpen] = useState(false);
  const [heldCarts, setHeldCarts] = useState<HeldCart[]>([]);


  const fetchRebalanceStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/agent/rebalance-status');
      if (res.ok) {
        const data = await res.json();
        if (data.active_session) {
          // If status changes from previous status, automatically un-dismiss the banner
          setRebalanceStatus(prev => {
            if (prev?.status !== data.status) {
              setRebalanceAlertDismissed(false);
            }
            return {
              status: data.status,
              ppob_enabled: data.ppob_enabled,
              alerts: data.alerts,
              recommendations: data.recommendations,
              current_cash: data.current_cash,
              current_float: data.current_float,
              total_liquidity: data.total_liquidity,
            };
          });
        } else {
          setRebalanceStatus(null);
        }
      }
    } catch (err) {
      console.error('Error fetching rebalance status:', err);
    }
  }, []);

  // Mode change handler with localStorage persistence
  const handleModeChange = useCallback((newMode: PosMode) => {
    const safeMode = sanitizePosMode(newMode, userRole, false);
    setMode(safeMode);
    try {
      localStorage.setItem('pos_preferred_mode', safeMode);
    } catch { /* ignore */ }
  }, [userRole]);

  // Fetch current user details on load to get the role
  useEffect(() => {
    fetch('/api/auth/me')
      .then(res => res.json())
      .then(data => {
        if (data.role) {
          setUserRole(data.role); setUserId(data.id);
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
        if (data.username) userNameRef.current = data.username;
        // Check active session
        fetch('/api/cashier-sessions/active')
          .then(res => res.json())
          .then(sData => {
            setActiveSession(sData.session);
            setCheckingSession(false);
            if (sData.session) {
              fetchRebalanceStatus();
            }
          })
          .catch(() => setCheckingSession(false));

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
      })
      .catch(() => setCheckingSession(false));
  }, [fetchRebalanceStatus]);

  useDeferredEffect(() => {
    if (activeSession) {
      void fetchRebalanceStatus();
    }
  }, [storeSettings.ppob_enabled, activeSession, fetchRebalanceStatus]);


  useDeferredEffect(() => {
    if (userId) {
      setHeldCarts(loadHeldCarts(`pos-held-carts:${userId}`));
    }
  }, [userId]);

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
    if (userId) saveHeldCarts(`pos-held-carts:${userId}`, result.list);
    applyCart([]);
    setDiscount(0);
    showToast(`Transaksi diparkir (${result.held?.label}).`, 'info');
  }, [heldCarts, cart, discount, userId, showToast, applyCart]);

  const handleRestoreHeldCart = useCallback((heldId: string) => {
    let workingList = heldCarts;
    if (cart.length > 0) {
      const parked = holdCart(workingList, cart, discount, 'Keranjang sebelumnya');
      if (parked.ok) {
        workingList = parked.list;
      }
    }
    const { popped, remaining } = popHeldCart(workingList, heldId);
    if (!popped) return;
    setHeldCarts(remaining);
    if (userId) saveHeldCarts(`pos-held-carts:${userId}`, remaining);
    applyCart(popped.items);
    setDiscount(popped.discount);
    showToast(`Transaksi "${popped.label}" dipulihkan.`, 'success');
    void syncCartStockFromCatalog(true);
  }, [heldCarts, cart, discount, userId, showToast, applyCart, syncCartStockFromCatalog]);

  const handleDeleteHeldCart = useCallback((heldId: string) => {
    const remaining = removeHeldCart(heldCarts, heldId);
    setHeldCarts(remaining);
    if (userId) saveHeldCarts(`pos-held-carts:${userId}`, remaining);
    showToast('Antrean parkir dihapus.', 'info');
  }, [heldCarts, userId, showToast]);

  // ── Mode switch ──────────────────────────────────────────────────────────────
  const handleF1 = useCallback(() => { handleModeChange('warung'); }, [handleModeChange]);
  const handleF3 = useCallback(() => { 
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


  // ── Add digital item to cart ────────────────────────────────────────────────
  const handleAddDigitalItem = useCallback((item: CartItem) => {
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

  // ── Barcode scan → product lookup (Warung only) ──────────────────────────────
  const handleScan = useCallback(async (barcode: string) => {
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
    showToast(`✓ "${product.name}" disimpan & ditambahkan ke keranjang`, 'success');
  }, [applyCart, showToast]);

  // ── Barcode scan in Admin Mode ───────────────────────────────────────────────
  const handleAdminScan = useCallback((barcode: string) => {
    setScannedBarcode({ code: barcode, timestamp: Date.now() });
  }, []);

  useDeferredEffect(() => {
    if (!userId) return;
    let active = true;
    const draftKey = 'pos-draft:' + userId;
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
      const receipt = JSON.parse(localStorage.getItem('pos-receipt:' + userId) || 'null');
      if (receipt) lastReceiptRef.current = { ...receipt, timestamp: new Date(receipt.timestamp) };
    } catch { /* Corrupt local draft never affects server transactions. */ }
    draftReady.current = true;
    async function recover() {
      const journal = JSON.parse(localStorage.getItem('pos-checkout:' + userId) || 'null');
      const res = await fetch('/api/sales/recover' + (journal ? '?key=' + journal.checkout_key : ''));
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
        try { localStorage.removeItem('pos-checkout:' + userId); } catch { /* Existing journal safely replays the same sale. */ }
        if (journal) applyCart([]);
        if (sale.status === 'completed') {
          lastReceiptRef.current = receipt;
          try { localStorage.setItem('pos-receipt:' + userId, JSON.stringify(receipt)); } catch { /* Receipt remains available in memory and on the server. */ }
          showToast('Transaksi sebelumnya sudah tersimpan. Struk dapat dicetak ulang.', 'success');
        }
      }
    }
    recover().catch(() => showToast('Pemulihan transaksi belum berhasil. Periksa koneksi lalu muat ulang.', 'error'));
    return () => { active = false; };
  }, [userId, showToast, applyCart, syncCartStockFromCatalog]);

  useEffect(() => {
    if (userId && draftReady.current) {
      try { localStorage.setItem('pos-draft:' + userId, JSON.stringify({ cart, discount })); }
      catch { /* Checkout separately requires a durable journal before sending. */ }
    }
  }, [userId, cart, discount]);

  // ── Warung checkout ──────────────────────────────────────────────────────────
  const handleCheckout = useCallback(async (
    method: 'CASH' | 'QRIS' | 'SPLIT' | 'DEBT',
    received: number,
    splitCash?: number,
    splitQris?: number,
    customerId?: string
  ) => {
    if (cart.length === 0 || paying || checkoutBusy.current || pendingQrisSale) return;
    checkoutBusy.current = true;
    setPaying(true);
    try {
      const total       = cart.reduce((s, i) => s + i.subtotal, 0);
      const finalTotal  = Math.max(0, total - discount);
      const change_given = (method === 'CASH' || method === 'QRIS') ? Math.max(0, received - finalTotal) : 0;
      let payload = {
        checkout_key: crypto.randomUUID(),
        total_amount:     total,
        discount:         discount,
        payment_method:   method,
        payment_received: method === 'SPLIT' ? (splitCash || 0) : received,
        change_given,
        split_cash_amount: method === 'SPLIT' ? splitCash : undefined,
        split_qris_amount: method === 'SPLIT' ? splitQris : undefined,
        customer_id:       customerId,
        items: cart.map(i => ({
          product_id: i.isAgent ? undefined : i.id,
          quantity:   i.qty,
          unit_price: i.price,
          subtotal:   i.subtotal,
          is_agent:   i.isAgent || undefined,
          barcode:    i.barcode || undefined,
          name:       i.name || undefined,
          digital_details: i.digitalDetails || undefined,
        })),
      };
      const journalKey = 'pos-checkout:' + userId;
      const previousAttempt = localStorage.getItem(journalKey);
      if (previousAttempt) payload = JSON.parse(previousAttempt);
      localStorage.setItem(journalKey, JSON.stringify(payload));
      const res = await fetch('/api/sales', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify(payload),
      });
      if (!res.ok) {
        const err = await res.json();
        if (res.status === 400 || res.status === 409) try { localStorage.removeItem(journalKey); } catch { /* Existing journal safely replays the same sale. */ }
        if (Array.isArray(err.items)) {
          applyCart(cartRef.current.map(item => {
            const index = payload.items.findIndex(row => row.product_id === item.id && !row.is_agent);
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
        showToast(typeof err.error === 'string' ? err.error : 'Data pembayaran tidak valid. Periksa nominal dan produk.', 'error');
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

      showToast(`✓ Sukses! Kode: ${data.transaction_code}`, 'success');

      // Build receipt data and print
      const receiptData = serverReceipt;
      try { localStorage.removeItem(journalKey); } catch { /* Existing journal safely replays the same sale. */ }
      try { localStorage.setItem('pos-receipt:' + userId, JSON.stringify(receiptData)); } catch { /* Receipt remains available in memory and on the server. */ }
      lastReceiptRef.current = receiptData;
      
      if (storeSettings.auto_print_receipt) {
        printReceipt(receiptData, storeSettings);
      } else {
        setPendingPrintReceipt({
          receipt: receiptData,
          kickDrawerOnSkip: method === 'CASH' || method === 'SPLIT',
        });
      }

      applyCart([]);
      void refreshProductCache(true);
      fetchRebalanceStatus();
    } catch {
      showToast('Koneksi bermasalah. Periksa server.', 'error');
    } finally {
      checkoutBusy.current = false;
      setPaying(false);
    }
  }, [cart, paying, showToast, discount, pendingQrisSale, userId, fetchRebalanceStatus, storeSettings, applyCart]);

  const handleReprint = useCallback(() => {
    if (lastReceiptRef.current) {
      printReceipt(lastReceiptRef.current, storeSettings);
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
      }, storeSettings);
    }
  }, [storeSettings]);

  const handleManualKickDrawer = useCallback(() => {
    fetch('/api/cash-drawer', { method: 'POST' })
      .then(res => {
        if (res.ok) {
          showToast('✓ Laci kasir terbuka', 'success');
        } else {
          showToast('Gagal membuka laci', 'error');
        }
      })
      .catch(() => showToast('Gagal koneksi ke laci', 'error'));
  }, [showToast]);

  const handleF7 = useCallback(() => {
    let element: HTMLInputElement | null = null;
    if (mode === 'warung') {
      element = document.getElementById('main-barcode-search-input') as HTMLInputElement;
    } else if (mode === 'admin') {
      element = document.getElementById('admin-product-search-input') as HTMLInputElement;
    }
    if (element) {
      element.focus();
      element.select();
    }
  }, [mode]);

  const handleCloseKasDetail = useCallback(() => {
    setShowKasDetail(false);
  }, []);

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
    onF3:     handleF3,
    onF4:     () => setShowKasDetail(prev => (rebalanceStatus ? !prev : false)),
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
    onAlt4:   () => window.dispatchEvent(new CustomEvent('hotkey-pay-debt')),
    onAltA:   () => window.dispatchEvent(new CustomEvent('hotkey-pay-exact-cash')),
    onAltN:   () => window.dispatchEvent(new CustomEvent('hotkey-add-non-barcode')),
    onAltP:   () => window.dispatchEvent(new CustomEvent('hotkey-trigger-pay')),
    onAltS:   () => window.dispatchEvent(new CustomEvent('hotkey-select-customer')),
    onAsterisk: handleManualKickDrawer,
  });

  const cartSubtotal = cart.reduce((s, i) => s + i.subtotal, 0);
  const grandTotal = Math.max(0, cartSubtotal - discount);

  return (
    <AppShell
      mode={mode}
      onModeChange={handleModeChange}
      userRole={userRole}
      onReprint={handleReprint}
      activeSession={activeSession}
      onCloseSession={() => setShowCloseSessionModal(true)}
      isAiOpen={isAiOpen}
      onToggleAi={() => setIsAiOpen(prev => !prev)}
      isShortcutsOpen={isShortcutsOpen}
      onToggleShortcuts={() => setIsShortcutsOpen(prev => !prev)}
      isCalculatorOpen={isCalculatorOpen}
      onToggleCalculator={() => setIsCalculatorOpen(prev => !prev)}
      onOpenShiftHistory={() => setIsShiftHistoryOpen(true)}
      onCancel={() => applyCart([])}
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

        {rebalanceStatus && rebalanceStatus.status !== 'healthy' && rebalanceStatus.alerts.length > 0 && !rebalanceAlertDismissed && (
          <div className="pos-operational-notice" role="status">
            <AlertTriangle size={17} aria-hidden="true" />
            <span>
              <strong>{storeSettings.ppob_enabled ? 'Saldo kas dan agen perlu diperiksa.' : 'Saldo kas laci perlu diperiksa.'}</strong>{' '}
              {rebalanceStatus.alerts.length} pemberitahuan.
            </span>
            <button type="button" className="notice-detail" onClick={async () => { await fetchRebalanceStatus(); setShowKasDetail(true); }}>Lihat rincian</button>
            <button type="button" className="notice-close" onClick={() => setRebalanceAlertDismissed(true)} aria-label="Tutup pemberitahuan saldo"><X size={16} /></button>
          </div>
        )}

        {/* Kas Detail Modal */}
        <ModalDialog
          id="kas-detail-dialog"
          open={Boolean(showKasDetail && rebalanceStatus)}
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
          {rebalanceStatus && (
            <>
              <div className="flex flex-col gap-3 mb-4 last:mb-0">
                <div className="flex justify-between items-center p-3 bg-surface-container-high rounded-xl">
                  <span className="text-sm text-on-surface-variant font-medium">Kas Fisik di Laci</span>
                  <span className="font-mono font-bold text-on-surface">Rp {(rebalanceStatus.current_cash ?? 0).toLocaleString('id-ID')}</span>
                </div>
                {storeSettings.ppob_enabled && (
                  <>
                    <div className="flex justify-between items-center p-3 bg-surface-container-high rounded-xl">
                      <span className="text-sm text-on-surface-variant font-medium">Saldo Float Digital</span>
                      <span className="font-mono font-bold text-on-surface">Rp {(rebalanceStatus.current_float ?? 0).toLocaleString('id-ID')}</span>
                    </div>
                    <div className="flex justify-between items-center p-3 bg-secondary-container/20 border border-secondary/20 rounded-xl">
                      <span className="text-sm font-semibold text-on-primary-container">Total Likuiditas</span>
                      <span className="font-mono font-bold text-secondary text-base">Rp {(rebalanceStatus.total_liquidity ?? 0).toLocaleString('id-ID')}</span>
                    </div>
                  </>
                )}
              </div>
              {rebalanceStatus.alerts.length > 0 && (
                <div className={`rounded-xl p-3 mb-4 last:mb-0 ${
                  rebalanceStatus.status === 'critical' ? 'bg-error-container text-on-error-container border border-error/25' : 'bg-warning-container text-on-warning-container border border-warning/25'
                }`}>
                  {rebalanceStatus.alerts.map((a, i) => <p key={i} className="text-xs font-semibold leading-snug mb-1 last:mb-0">{a}</p>)}
                </div>
              )}
              {rebalanceStatus.recommendations.length > 0 && (
                <div className="bg-surface-container-highest rounded-xl p-3">
                  <p className="text-xs font-bold text-on-surface-variant uppercase tracking-wider mb-1">Rekomendasi</p>
                  {rebalanceStatus.recommendations.map((r, i) => <p key={i} className="text-xs text-on-surface leading-snug">• {r}</p>)}
                </div>
              )}
            </>
          )}
        </ModalDialog>

        <div className="flex-1 flex flex-col sm:flex-row gap-3.5 overflow-hidden relative">
          {mode === 'warung' ? (
        <>
          <CartTable
            items={cart}
            ppobEnabled={storeSettings.ppob_enabled}
            heldCarts={heldCarts}
            onHoldCart={handleHoldCurrentCart}
            onRestoreHeldCart={handleRestoreHeldCart}
            onDeleteHeldCart={handleDeleteHeldCart}
            onScan={handleScan}
            onRemove={handleRemove}
            onBulkRemove={handleBulkRemove}
            onChangeQty={handleChangeQty}
            onAddDigitalItem={handleAddDigitalItem}
            onOpenCatalog={userRole === 'owner' ? () => {
              setAdminInitialTab('products');
              handleModeChange('admin');
            } : undefined}
          />

          {/* Desktop/Tablet Payment Panel (>=640px) */}
          <div className="hidden sm:block shrink-0">
            <PaymentPanel
              warungTotal={cart.filter(i => !i.isAgent).reduce((s, i) => s + i.subtotal, 0)}
              agentTotal={cart.filter(i => i.isAgent).reduce((s, i) => s + (i.modal_price || 0), 0)}
              agentFee={cart.filter(i => i.isAgent).reduce((s, i) => s + (i.price - (i.modal_price || 0)), 0)}
              discount={discount}
              onDiscountChange={setDiscount}
              grandTotal={grandTotal}
              onPay={handleCheckout}
              paying={paying}
              activeDiscounts={activeDiscounts}
            />
          </div>

          {/* Mobile Payment Panel Drawer (<640px) */}
          {isPaymentDrawerOpen && (
            <PaymentPanel
              warungTotal={cart.filter(i => !i.isAgent).reduce((s, i) => s + i.subtotal, 0)}
              agentTotal={cart.filter(i => i.isAgent).reduce((s, i) => s + (i.modal_price || 0), 0)}
              agentFee={cart.filter(i => i.isAgent).reduce((s, i) => s + (i.price - (i.modal_price || 0)), 0)}
              discount={discount}
              onDiscountChange={setDiscount}
              grandTotal={grandTotal}
              onPay={(method, received, splitCash, splitQris, customerId) => {
                setIsPaymentDrawerOpen(false);
                handleCheckout(method, received, splitCash, splitQris, customerId);
              }}
              paying={paying}
              activeDiscounts={activeDiscounts}
              isMobileDrawer
              onCloseMobileDrawer={() => setIsPaymentDrawerOpen(false)}
            />
          )}

          {/* Mobile Sticky Checkout Action Bar (<640px) */}
          {mode === 'warung' && cart.length > 0 && (
            <div className="sm:hidden fixed bottom-16 left-0 right-0 z-30 p-3 px-4 bg-surface-container/95 backdrop-blur-md border-t border-outline-variant/60 shadow-2xl flex items-center justify-between gap-3 animate-in slide-in-from-bottom-2 duration-200">
              <div className="flex flex-col min-w-0">
                <span className="text-[11px] font-semibold text-on-surface-variant uppercase tracking-wider">
                  {cart.reduce((s, i) => s + i.qty, 0)} Item di Keranjang
                </span>
                <span className="font-mono font-extrabold text-base text-primary truncate">
                  Rp {grandTotal.toLocaleString('id-ID')}
                </span>
              </div>
              <button
                onClick={() => setIsPaymentDrawerOpen(true)}
                className="bg-primary hover:bg-primary/90 text-on-primary font-bold text-sm px-5 py-2.5 rounded-xl shadow-lg shadow-primary/25 active:scale-95 transition-all flex items-center gap-2 cursor-pointer shrink-0"
              >
                <span>BAYAR SEKARANG</span>
                <Banknote size={18} />
              </button>
            </div>
          )}
        </>

      ) : (
        <AdminWorkspace
          onToast={showToast}
          scannedBarcode={scannedBarcode}
          initialTab={adminInitialTab}
        />
      )}
        </div>

      </div>

      {pendingQrisSale && (
        <QrisPaymentModal
          sale={pendingQrisSale}
          onSuccess={() => {
            showToast('✓ Sukses! Pembayaran QRIS diterima.', 'success');
            
            const isSplit = pendingQrisSale.split_qris_amount !== undefined && pendingQrisSale.split_qris_amount > 0;
            const receiptData: WarungReceiptData = {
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
            try { localStorage.removeItem('pos-checkout:' + userId); } catch { /* Existing journal safely replays the same sale. */ }
            try { localStorage.setItem('pos-receipt:' + userId, JSON.stringify(receiptData)); } catch { /* Receipt remains available in memory and on the server. */ }
            if (storeSettings.auto_print_receipt) {
              printReceipt(receiptData, storeSettings);
            } else {
              setPendingPrintReceipt({
                receipt: receiptData,
                kickDrawerOnSkip: isSplit,
              });
            }

            applyCart([]);
            setPendingQrisSale(null);
            void refreshProductCache(true);
            fetchRebalanceStatus();
          }}
          onCancel={(msg) => {
            try { localStorage.removeItem('pos-checkout:' + userId); } catch { /* Existing journal safely replays the same sale. */ }
            if (msg) showToast(msg, 'error');
            setPendingQrisSale(null);
          }}
          showToast={showToast}
        />
      )}

      {/* Session Opening Modal */}
      {userRole && !checkingSession && !activeSession && (
        <CashSessionModal
          mode="open"
          onSuccess={(session) => {
            setActiveSession(session);
            fetchRebalanceStatus();
          }}
        />
      )}

      {/* Session Closing Modal */}
      {showCloseSessionModal && (
        <CashSessionModal
          mode="close"
          onSuccess={() => {
            setActiveSession(null);
            setShowCloseSessionModal(false);
            setRebalanceStatus(null);
          }}
          onClose={() => setShowCloseSessionModal(false)}
        />
      )}

      <AIAssistant userRole={userRole} isOpen={isAiOpen} onClose={() => setIsAiOpen(false)} />

      <KeyboardShortcutsModal isOpen={isShortcutsOpen} onClose={() => setIsShortcutsOpen(false)} />

      <CalculatorModal isOpen={isCalculatorOpen} onClose={() => setIsCalculatorOpen(false)} />

      <ShiftSalesModal
        open={isShiftHistoryOpen}
        onClose={() => setIsShiftHistoryOpen(false)}
        onToast={showToast}
      />

      {/* Quick Add Product Modal — triggered when barcode scan returns 404 */}
      {quickAddBarcode && (
        <QuickAddProductModal
          barcode={quickAddBarcode}
          onSaved={handleQuickAddSaved}
          onClose={() => setQuickAddBarcode(null)}
        />
      )}

      {/* Non-blocking Print Receipt Confirmation Dialog */}
      <ConfirmDialog
        id="print-receipt-confirm-dialog"
        open={Boolean(pendingPrintReceipt)}
        title="Cetak Struk Belanja?"
        description="Struk akan dikirim ke printer thermal yang terhubung. Anda dapat mengaktifkan cetak otomatis di Pengaturan Toko."
        confirmLabel="Cetak Struk"
        cancelLabel="Lewati"
        onConfirm={() => {
          if (pendingPrintReceipt) {
            printReceipt(pendingPrintReceipt.receipt, storeSettings);
          }
          setPendingPrintReceipt(null);
        }}
        onCancel={() => {
          if (pendingPrintReceipt?.kickDrawerOnSkip) {
            fetch('/api/cash-drawer', { method: 'POST' }).catch(() => {});
          }
          setPendingPrintReceipt(null);
        }}
      />
    </AppShell>
  );
}
