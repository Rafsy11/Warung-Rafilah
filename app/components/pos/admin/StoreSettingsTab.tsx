"use client";

import React, { useState, useRef, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import {
  Store,
  Printer,
  QrCode,
  Save,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Upload,
  Trash2,
  CreditCard,
  Laptop,
  Building2,
  Plus,
  Download,
  ShieldAlert,
  Clock,
  RefreshCw,
  SlidersHorizontal,
  Banknote,
  Maximize2,
  ArrowUpCircle,
  BadgeCheck,
  Award,
  LayoutGrid,
  List,
  ReceiptText,
} from 'lucide-react';
import {
  DEFAULT_TAX_LABEL,
  DEFAULT_TAX_RATE_PCT,
  MAX_STORE_NPWP_LENGTH,
  MAX_TAX_LABEL_LENGTH,
  MAX_TAX_RATE_PCT,
  MIN_TAX_RATE_PCT,
  TAX_RATE_PRESETS,
} from '@/lib/pos/tax';
import {
  DEFAULT_LOYALTY_PROGRAM,
  LOYALTY_SETTINGS_EVENT,
  LOYALTY_SETTINGS_STORAGE_KEY,
  type LoyaltyProgramConfig,
} from '@/lib/loyalty/whatsapp-receipt';
import { useDeferredEffect } from '@/lib/useDeferredEffect';
import { useStoreSettings } from '@/components/providers/StoreSettingsProvider';
import { extractHttpResponseError } from '@/lib/api/client';
import { sanitizeNumericFieldInput } from '@/lib/pos/product-input-validation';
import type { TenantSubscriptionSummary, SubscriptionState } from '@/lib/saas/plans';
import type { OutletSummary } from '@/types/api';
import ModalDialog from '@/components/ui/ModalDialog';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import SupportContactModal from '@/components/pos/SupportContactModal';
import { clearProductCache } from '@/lib/cache/product-cache';
import {
  DEFAULT_SHIFT_EARLY_CLOSE_MINUTES,
  MAX_QRIS_IMAGE_DATA_LENGTH,
  MAX_SHIFT_EARLY_CLOSE_MINUTES,
  MAX_SHIFT_MIN_DURATION_MINUTES,
  MAX_STORE_SESSION_HOURS,
  MIN_STORE_SESSION_HOURS,
  SESSION_DURATION_PRESET_HOURS,
  STORE_SETTINGS_LIMITS,
  VALID_IDLE_LOCK_MINUTES,
  type IdleLockMinutes,
  type PosLayoutMode,
  type PrintMode,
  type ReceiptPaperWidth,
} from '@/lib/store-settings-types';
import {
  DEFAULT_DEVICE_PREFERENCES,
  readDevicePreferences,
  resolveEffectivePrintSettings,
  supportsWebBluetooth,
  writeDevicePreferences,
  type DevicePrintPreferences,
  type EffectivePrintMode,
  type PaperWidthOverride,
  type PrintModeOverride,
} from '@/lib/device/device-preferences';
import {
  checkAppUpdate,
  getDesktopConfig,
  getDesktopSystemProfile,
  getKioskState,
  installAppUpdate,
  isTauriDesktop,
  listNativePrinters,
  openCashDrawerNative,
  openDesktopLauncher,
  printRawEscPosNative,
  saveDesktopConfig,
  setKioskMode,
  type DesktopConfig,
  type DesktopSystemProfile,
  type KioskState,
  type NativePrinterOverride,
  type NativePrintersResponse,
  type PrinterTransport,
  type UpdateCheckResult,
} from '@/lib/desktop/tauri-bridge';
import { generateEscPosCommands } from '@/lib/print/escpos';
import { printReceipt } from '@/lib/print/receipt';

interface StoreSettingsTabProps {
  onToast: (msg: string, type: 'success' | 'error' | 'info') => void;
  tenantId?: string;
  outletId?: string;
  onSwitchOutlet?: (outletId: string) => void;
  onOutletsChanged?: () => void;
  localCupsPrintEnabled?: boolean;
}

const PRINT_MODE_OPTIONS: ReadonlyArray<{
  value: PrintMode;
  label: string;
  desc: string;
}> = [
  {
    value: 'browser',
    label: 'Browser Print / PDF (Universal)',
    desc: 'Cocok untuk printer USB Windows/Mac, AirPrint iOS/iPadOS, atau simpan PDF struk.',
  },
  {
    value: 'bluetooth',
    label: 'Bluetooth Thermal (Web Bluetooth)',
    desc: 'Koneksi langsung ke printer thermal Bluetooth dari Chrome/Edge Android atau Desktop.',
  },
  {
    value: 'cups',
    label: 'Printer Thermal Lokal Server',
    desc: 'Cetak otomatis langsung ke printer thermal yang terhubung ke server lokal toko (tanpa dialog browser).',
  },
];

const PAPER_WIDTH_OPTIONS: ReadonlyArray<{
  value: ReceiptPaperWidth;
  label: string;
  desc: string;
}> = [
  {
    value: 58,
    label: '58mm (32 kolom)',
    desc: 'Standar printer thermal portabel, Bluetooth mini, dan kasir ringkas.',
  },
  {
    value: 80,
    label: '80mm (48 kolom)',
    desc: 'Standar printer thermal desktop/meja dengan nama produk lebih lebar.',
  },
];

const PRINT_MODE_SHORT_LABEL: Record<EffectivePrintMode, string> = {
  browser: 'Browser / PDF',
  bluetooth: 'Bluetooth',
  cups: 'Server Lokal',
  native_desktop: 'Native Desktop',
};

const SERIAL_BAUD_RATES: readonly number[] = [9600, 19200, 38400, 57600, 115200] as const;
const DEFAULT_TCP_PORT = 9100;
const DEFAULT_SERIAL_BAUD_RATE = 9600;
const MB_PER_GB = 1024;
const MAX_PERCENT = 100;

const SUBSCRIPTION_STATE_META: Record<
  SubscriptionState,
  { label: string; badgeClass: string }
> = {
  active: {
    label: 'Aktif',
    badgeClass: 'bg-success-container text-on-success-container border-success/25',
  },
  trial: {
    label: 'Uji Coba',
    badgeClass: 'bg-primary-container text-on-primary-container border-signal-teal/30',
  },
  grace: {
    label: 'Masa Tenggang',
    badgeClass: 'bg-warning-container text-on-warning-container border-warning/30',
  },
  expired: {
    label: 'Berakhir',
    badgeClass: 'bg-error-container text-on-error-container border-error/25',
  },
  suspended: {
    label: 'Ditangguhkan',
    badgeClass: 'bg-error-container text-on-error-container border-error/25',
  },
  archived: {
    label: 'Diarsipkan',
    badgeClass: 'bg-surface-container-high text-on-surface-variant border-outline-variant',
  },
};

function formatSubscriptionDate(iso: string | null): string {
  if (!iso) return 'Tanpa batas waktu';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return '—';
  try {
    return parsed.toLocaleDateString('id-ID', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
  } catch {
    return parsed.toISOString().slice(0, 10);
  }
}

function getQuotaPercent(used: number, limit: number): number {
  if (limit <= 0) return 0;
  return Math.min(MAX_PERCENT, Math.max(0, Math.round((used / limit) * MAX_PERCENT)));
}

const MAX_QRIS_DIMENSION_PX = 480;

async function compressQrisImage(file: File): Promise<string> {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
    throw new Error('Format file harus PNG, JPG, atau WebP.');
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Gagal membaca file gambar QRIS.'));
      el.src = objectUrl;
    });

    const scale = Math.min(1, MAX_QRIS_DIMENSION_PX / Math.max(img.width, img.height, 1));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Browser tidak mendukung pemrosesan gambar.');

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    const pngUrl = canvas.toDataURL('image/png');
    if (pngUrl.length <= MAX_QRIS_IMAGE_DATA_LENGTH) {
      return pngUrl;
    }

    const jpegUrl = canvas.toDataURL('image/jpeg', 0.85);
    if (jpegUrl.length <= MAX_QRIS_IMAGE_DATA_LENGTH) {
      return jpegUrl;
    }

    throw new Error('Gambar terlalu besar setelah kompresi. Gunakan gambar QRIS yang lebih kecil.');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Owner-only Store Profile, Receipt Printer Mode, Static QRIS Upload, and Operational Preferences form.
 * Follows Modern Web Guidance accessible form patterns: explicit label/id pairs,
 * fieldset/legend grouping, radio selection matrix, autocomplete hints, and non-blocking validation.
 */
export default function StoreSettingsTab({
  onToast,
  tenantId,
  outletId,
  onSwitchOutlet,
  onOutletsChanged,
  localCupsPrintEnabled = false,
}: StoreSettingsTabProps) {
  const router = useRouter();
  const { settings, loading, updateSettings } = useStoreSettings();
  const qrisFileRef = useRef<HTMLInputElement>(null);

  const [tenantName, setTenantName] = useState(settings.tenant_name);
  const [storeName, setStoreName] = useState(settings.store_name);
  const [storeSubtitle, setStoreSubtitle] = useState(settings.store_subtitle);
  const [storeAddress, setStoreAddress] = useState(settings.store_address);
  const [storePhone, setStorePhone] = useState(settings.store_phone);
  const [qrisNmid, setQrisNmid] = useState(settings.qris_nmid);
  const [qrisImageData, setQrisImageData] = useState(settings.qris_image_data);
  const [receiptFooter, setReceiptFooter] = useState(settings.receipt_footer);
  const [printMode, setPrintMode] = useState<PrintMode>(settings.print_mode);
  const [receiptPaperWidth, setReceiptPaperWidth] = useState<ReceiptPaperWidth>(settings.receipt_paper_width);
  const [posLayoutMode, setPosLayoutMode] = useState<PosLayoutMode>(settings.pos_layout_mode);
  const [autoPrintReceipt, setAutoPrintReceipt] = useState(settings.auto_print_receipt);
  const [splitPaymentEnabled, setSplitPaymentEnabled] = useState(settings.split_payment_enabled);
  const [transferPaymentEnabled, setTransferPaymentEnabled] = useState(settings.transfer_payment_enabled);
  const [sessionDurationHours, setSessionDurationHours] = useState<number>(settings.session_duration_hours);
  const [shiftClosingTime, setShiftClosingTime] = useState<string>(settings.shift_closing_time ?? '');
  const [shiftEarlyCloseThresholdMinutes, setShiftEarlyCloseThresholdMinutes] = useState<string>(
    String(settings.shift_early_close_threshold_minutes ?? DEFAULT_SHIFT_EARLY_CLOSE_MINUTES)
  );
  const [shiftMinDurationMinutes, setShiftMinDurationMinutes] = useState<string>(
    String(settings.shift_min_duration_minutes ?? 0)
  );
  const [idleLockMinutes, setIdleLockMinutes] = useState<IdleLockMinutes>(settings.idle_lock_minutes ?? 0);
  const [taxEnabled, setTaxEnabled] = useState<boolean>(settings.tax_enabled);
  const [taxLabel, setTaxLabel] = useState<string>(settings.tax_label || DEFAULT_TAX_LABEL);
  const [taxRatePct, setTaxRatePct] = useState<string>(String(settings.tax_rate_pct ?? DEFAULT_TAX_RATE_PCT));
  const [taxInclusive, setTaxInclusive] = useState<boolean>(settings.tax_inclusive !== false);
  const [storeNpwp, setStoreNpwp] = useState<string>(settings.store_npwp || '');
  const [loyaltySaved, setLoyaltySaved] = useState<LoyaltyProgramConfig>(DEFAULT_LOYALTY_PROGRAM);
  const [loyaltyDraft, setLoyaltyDraft] = useState<LoyaltyProgramConfig>(DEFAULT_LOYALTY_PROGRAM);
  const [loyaltyLoaded, setLoyaltyLoaded] = useState(false);
  const [pendingToggleOutlet, setPendingToggleOutlet] = useState<OutletSummary | null>(null);
  const [pendingDefaultOutlet, setPendingDefaultOutlet] = useState<OutletSummary | null>(null);
  const [pendingSwitchOutlet, setPendingSwitchOutlet] = useState<OutletSummary | null>(null);
  const [confirmKioskEnable, setConfirmKioskEnable] = useState(false);
  const [confirmInstallUpdate, setConfirmInstallUpdate] = useState(false);
  const [pendingCriticalSave, setPendingCriticalSave] = useState<string[] | null>(null);

  const [devicePrefs, setDevicePrefs] = useState<DevicePrintPreferences>(DEFAULT_DEVICE_PREFERENCES);
  const [bluetoothSupported, setBluetoothSupported] = useState(true);

  // Tauri v2 desktop-only state (stays empty/hidden in regular browsers)
  const [desktopRuntime, setDesktopRuntime] = useState(false);
  const [desktopProfile, setDesktopProfile] = useState<DesktopSystemProfile | null>(null);
  const [desktopConfig, setDesktopConfig] = useState<DesktopConfig | null>(null);
  const [nativePrinters, setNativePrinters] = useState<NativePrintersResponse>({
    spooler_printers: [],
    serial_ports: [],
  });
  const [loadingNativePrinters, setLoadingNativePrinters] = useState(false);
  const [savingDesktopConfig, setSavingDesktopConfig] = useState(false);
  const [testingNativePrint, setTestingNativePrint] = useState(false);
  const [testingCashDrawer, setTestingCashDrawer] = useState(false);
  const [kioskState, setKioskState] = useState<KioskState | null>(null);
  const [togglingKiosk, setTogglingKiosk] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [updateResult, setUpdateResult] = useState<UpdateCheckResult | null>(null);
  const [upgradeSupportOpen, setUpgradeSupportOpen] = useState(false);

  // Multi-outlet management state
  const [outlets, setOutlets] = useState<OutletSummary[]>([]);
  const [loadingOutlets, setLoadingOutlets] = useState(false);
  const [outletsLoadError, setOutletsLoadError] = useState('');

  // Subscription & quota summary loaded once from /api/auth/me
  const [subscriptionInfo, setSubscriptionInfo] = useState<TenantSubscriptionSummary | null>(null);
  const [usageInfo, setUsageInfo] = useState<{ outlets: number; staff: number } | null>(null);
  const [loadingSubscription, setLoadingSubscription] = useState(true);
  const [subscriptionLoadError, setSubscriptionLoadError] = useState('');
  const [addOutletOpen, setAddOutletOpen] = useState(false);
  const [newOutletName, setNewOutletName] = useState('');
  const [newOutletAddress, setNewOutletAddress] = useState('');
  const [newOutletPhone, setNewOutletPhone] = useState('');
  const [creatingOutlet, setCreatingOutlet] = useState(false);
  const [togglingOutletId, setTogglingOutletId] = useState<string | null>(null);
  const [settingDefaultOutletId, setSettingDefaultOutletId] = useState<string | null>(null);
  const [deleteOutletTarget, setDeleteOutletTarget] = useState<OutletSummary | null>(null);
  const [deleteOutletConfirmName, setDeleteOutletConfirmName] = useState('');
  const [deletingOutlet, setDeletingOutlet] = useState(false);

  // Tenant data export & close-account state
  const [exportingData, setExportingData] = useState(false);
  const [closeAccountOpen, setCloseAccountOpen] = useState(false);
  const [closePassword, setClosePassword] = useState('');
  const [closeConfirmText, setCloseConfirmText] = useState('');
  const [closingAccount, setClosingAccount] = useState(false);
  const [closeAccountError, setCloseAccountError] = useState('');

  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [savedNotice, setSavedNotice] = useState(false);
  const [taxRateWarning, setTaxRateWarning] = useState('');
  const [loyaltyTargetWarning, setLoyaltyTargetWarning] = useState('');
  const [loyaltyRewardWarning, setLoyaltyRewardWarning] = useState('');
  const [loyaltyMinSpendWarning, setLoyaltyMinSpendWarning] = useState('');
  const [sessionHoursText, setSessionHoursText] = useState<string>(String(settings.session_duration_hours));
  const [sessionHoursWarning, setSessionHoursWarning] = useState('');
  const [shiftEarlyWarning, setShiftEarlyWarning] = useState('');
  const [shiftMinDurationWarning, setShiftMinDurationWarning] = useState('');
  const [tcpPortText, setTcpPortText] = useState<string>(String(DEFAULT_TCP_PORT));
  const [tcpPortWarning, setTcpPortWarning] = useState('');

  const fetchOutlets = useCallback(async () => {
    setLoadingOutlets(true);
    setOutletsLoadError('');
    try {
      const res = await fetch('/api/outlets?include_inactive=true', { cache: 'no-store' });
      if (res.status === 401) {
        if (typeof window !== 'undefined' && window.location.pathname !== '/login') {
          window.location.href = '/login?reason=session_expired';
        }
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setOutlets(Array.isArray(data.items) ? data.items : []);
      } else {
        setOutletsLoadError(
          extractHttpResponseError(res, data, 'Gagal memuat daftar cabang.').message
        );
      }
    } catch {
      setOutletsLoadError('Koneksi ke server terputus. Periksa jaringan Anda.');
    } finally {
      setLoadingOutlets(false);
    }
  }, []);

  useDeferredEffect(() => {
    void fetchOutlets();
  }, [fetchOutlets, outletId]);

  const fetchSubscription = useCallback(async (signal?: AbortSignal) => {
    setLoadingSubscription(true);
    setSubscriptionLoadError('');
    try {
      const res = await fetch('/api/auth/me', {
        cache: 'no-store',
        signal,
      });
      if (res.status === 401) {
        if (typeof window !== 'undefined' && window.location.pathname !== '/login') {
          window.location.href = '/login?reason=session_expired';
        }
        return;
      }
      const data = (await res.json().catch(() => ({}))) as {
        subscription?: TenantSubscriptionSummary | null;
        usage?: { outlets: number; staff: number } | null;
      };
      if (!res.ok) {
        setSubscriptionLoadError(
          extractHttpResponseError(res, data, 'Gagal memuat informasi paket langganan.').message
        );
        return;
      }
      if (data.subscription) setSubscriptionInfo(data.subscription);
      if (data.usage) setUsageInfo(data.usage);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setSubscriptionLoadError('Koneksi ke server terputus. Periksa jaringan Anda.');
    } finally {
      setLoadingSubscription(false);
    }
  }, []);

  useDeferredEffect(() => {
    const controller = new AbortController();
    void fetchSubscription(controller.signal);
    return () => controller.abort();
  }, [fetchSubscription]);

  const handleCreateOutlet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newOutletName.trim().length < 2) {
      onToast('Nama cabang minimal 2 karakter.', 'error');
      return;
    }
    setCreatingOutlet(true);
    try {
      const res = await fetch('/api/outlets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: newOutletName.trim(),
          address: newOutletAddress.trim(),
          phone: newOutletPhone.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onToast(extractHttpResponseError(res, data, 'Gagal menambah cabang.').message, 'error');
        return;
      }
      setAddOutletOpen(false);
      setNewOutletName('');
      setNewOutletAddress('');
      setNewOutletPhone('');
      onToast(`Cabang "${data.outlet?.name || 'baru'}" berhasil ditambahkan.`, 'success');
      void fetchOutlets();
      void fetchSubscription();
      onOutletsChanged?.();
    } catch {
      onToast('Koneksi bermasalah saat menambah cabang.', 'error');
    } finally {
      setCreatingOutlet(false);
    }
  };

  const handleToggleOutletActive = async (target: OutletSummary) => {
    setTogglingOutletId(target.id);
    try {
      const res = await fetch(`/api/outlets/${target.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_active: !target.is_active }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onToast(extractHttpResponseError(res, data, 'Gagal mengubah status cabang.').message, 'error');
        return;
      }
      onToast(
        `Cabang "${target.name}" ${target.is_active ? 'dinonaktifkan' : 'diaktifkan kembali'}.`,
        'success'
      );
      void fetchOutlets();
      void fetchSubscription();
      onOutletsChanged?.();
    } catch {
      onToast('Koneksi bermasalah saat memperbarui cabang.', 'error');
    } finally {
      setTogglingOutletId(null);
    }
  };

  const handleSetDefaultOutlet = async (target: OutletSummary) => {
    setSettingDefaultOutletId(target.id);
    try {
      const res = await fetch(`/api/outlets/${target.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_default: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onToast(
          extractHttpResponseError(res, data, 'Gagal mengubah cabang utama.').message,
          'error'
        );
        return;
      }
      onToast(`"${target.name}" sekarang ditetapkan sebagai cabang utama.`, 'success');
      void fetchOutlets();
      onOutletsChanged?.();
    } catch {
      onToast('Koneksi bermasalah saat menetapkan cabang utama.', 'error');
    } finally {
      setSettingDefaultOutletId(null);
    }
  };

  const handleDeleteOutlet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deleteOutletTarget) return;
    if (deleteOutletConfirmName.trim().toLowerCase() !== deleteOutletTarget.name.trim().toLowerCase()) {
      onToast(`Ketik nama cabang "${deleteOutletTarget.name}" secara tepat.`, 'error');
      return;
    }
    setDeletingOutlet(true);
    try {
      const res = await fetch(`/api/outlets/${deleteOutletTarget.id}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmName: deleteOutletConfirmName.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onToast(
          extractHttpResponseError(res, data, 'Gagal menghapus cabang.').message,
          'error'
        );
        return;
      }
      const deletedName = deleteOutletTarget.name;
      setDeleteOutletTarget(null);
      setDeleteOutletConfirmName('');
      onToast(`Cabang "${deletedName}" berhasil dihapus permanen.`, 'success');
      void fetchOutlets();
      void fetchSubscription();
      onOutletsChanged?.();
    } catch {
      onToast('Koneksi bermasalah saat menghapus cabang.', 'error');
    } finally {
      setDeletingOutlet(false);
    }
  };

  const handleExportTenantData = async () => {
    setExportingData(true);
    try {
      const res = await fetch('/api/tenant/export', { cache: 'no-store' });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        onToast(extractHttpResponseError(res, err, 'Gagal mengekspor data toko.').message, 'error');
        return;
      }
      const blob = await res.blob();
      const disposition = res.headers.get('Content-Disposition') || '';
      const match = disposition.match(/filename="([^"]+)"/);
      const filename = match?.[1] || 'Fahinex_Export.json';
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      onToast('Snapshot data toko (JSON) berhasil diunduh.', 'success');
    } catch {
      onToast('Koneksi bermasalah saat mengunduh ekspor data.', 'error');
    } finally {
      setExportingData(false);
    }
  };

  const handleCloseAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setCloseAccountError('');
    if (!closePassword) {
      setCloseAccountError('Masukkan password pemilik untuk konfirmasi.');
      return;
    }
    if (closeConfirmText.trim().toLowerCase() !== 'tutup') {
      setCloseAccountError('Ketik kata "TUTUP" untuk melanjutkan.');
      return;
    }

    setClosingAccount(true);
    try {
      const res = await fetch('/api/tenant/close-account', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          password: closePassword,
          confirmText: closeConfirmText.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setCloseAccountError(
          extractHttpResponseError(res, data, 'Gagal menonaktifkan akun usaha.').message
        );
        return;
      }
      clearProductCache();
      setCloseAccountOpen(false);
      router.push('/login');
      router.refresh();
    } catch {
      setCloseAccountError('Koneksi bermasalah. Coba kembali.');
    } finally {
      setClosingAccount(false);
    }
  };

  useDeferredEffect(() => {
    setTenantName(settings.tenant_name);
    setStoreName(settings.store_name);
    setStoreSubtitle(settings.store_subtitle);
    setStoreAddress(settings.store_address);
    setStorePhone(settings.store_phone);
    setQrisNmid(settings.qris_nmid);
    setQrisImageData(settings.qris_image_data);
    setReceiptFooter(settings.receipt_footer);
    setPrintMode(settings.print_mode);
    setReceiptPaperWidth(settings.receipt_paper_width);
    setPosLayoutMode(settings.pos_layout_mode);
    setAutoPrintReceipt(settings.auto_print_receipt);
    setSplitPaymentEnabled(settings.split_payment_enabled);
    setTransferPaymentEnabled(settings.transfer_payment_enabled);
    setSessionDurationHours(settings.session_duration_hours);
    setSessionHoursText(String(settings.session_duration_hours));
    setShiftClosingTime(settings.shift_closing_time ?? '');
    setShiftEarlyCloseThresholdMinutes(
      String(settings.shift_early_close_threshold_minutes ?? DEFAULT_SHIFT_EARLY_CLOSE_MINUTES)
    );
    setShiftMinDurationMinutes(String(settings.shift_min_duration_minutes ?? 0));
    setIdleLockMinutes(settings.idle_lock_minutes ?? 0);
    setTaxEnabled(settings.tax_enabled);
    setTaxLabel(settings.tax_label || DEFAULT_TAX_LABEL);
    setTaxRatePct(String(settings.tax_rate_pct ?? DEFAULT_TAX_RATE_PCT));
    setTaxInclusive(settings.tax_inclusive !== false);
    setStoreNpwp(settings.store_npwp || '');
    setTaxRateWarning('');
    setLoyaltyTargetWarning('');
    setLoyaltyRewardWarning('');
    setLoyaltyMinSpendWarning('');
    setSessionHoursWarning('');
    setShiftEarlyWarning('');
    setShiftMinDurationWarning('');
  }, [settings]);

  useDeferredEffect(() => {
    setDevicePrefs(readDevicePreferences({ tenantId, outletId }));
    setBluetoothSupported(supportsWebBluetooth());
  }, [tenantId, outletId]);

  useDeferredEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch('/api/loyalty/settings', {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!res.ok || cancelled) return;
        const data = (await res.json().catch(() => ({}))) as { program?: LoyaltyProgramConfig };
        if (cancelled || !data.program) return;
        setLoyaltySaved(data.program);
        setLoyaltyDraft(data.program);
      } catch {
        // Keep defaults if loyalty endpoint is unreachable
      } finally {
        if (!cancelled) setLoyaltyLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [tenantId, outletId]);

  const refreshNativePrinters = useCallback(async () => {
    if (!isTauriDesktop()) return;
    setLoadingNativePrinters(true);
    try {
      const list = await listNativePrinters();
      setNativePrinters(list);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal membaca daftar printer sistem.';
      onToast(msg, 'error');
    } finally {
      setLoadingNativePrinters(false);
    }
  }, [onToast]);

  useDeferredEffect(() => {
    if (!isTauriDesktop()) return;
    setDesktopRuntime(true);
    let cancelled = false;
    void (async () => {
      try {
        const [profile, cfg, kiosk] = await Promise.all([
          getDesktopSystemProfile(),
          getDesktopConfig(),
          getKioskState().catch(() => null),
        ]);
        if (cancelled) return;
        setDesktopProfile(profile);
        setDesktopConfig(cfg);
        setTcpPortText(String(cfg.printer_tcp_port || DEFAULT_TCP_PORT));
        setTcpPortWarning('');
        if (kiosk) setKioskState(kiosk);
      } catch (err) {
        if (!cancelled) {
          const msg = err instanceof Error ? err.message : 'Gagal memuat profil desktop Tauri.';
          onToast(msg, 'error');
        }
      }
      if (!cancelled) {
        await refreshNativePrinters();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [refreshNativePrinters]);

  const buildDesktopPrinterOverride = (): NativePrinterOverride | undefined => {
    if (!desktopConfig) return undefined;
    return {
      printer_transport: desktopConfig.printer_transport,
      printer_name: desktopConfig.printer_name.trim(),
      printer_tcp_host: desktopConfig.printer_tcp_host.trim(),
      printer_tcp_port: desktopConfig.printer_tcp_port || DEFAULT_TCP_PORT,
      printer_serial_port: desktopConfig.printer_serial_port.trim(),
      printer_baud_rate: desktopConfig.printer_baud_rate || DEFAULT_SERIAL_BAUD_RATE,
    };
  };

  const handleSaveDesktopPrinterConfig = async () => {
    if (!desktopConfig || savingDesktopConfig) return;
    setSavingDesktopConfig(true);
    try {
      const latestConfig = await getDesktopConfig().catch(() => desktopConfig);
      const merged: DesktopConfig = {
        ...latestConfig,
        ...desktopConfig,
        printer_name: desktopConfig.printer_name.trim(),
        printer_tcp_host: desktopConfig.printer_tcp_host.trim(),
        printer_tcp_port: Math.max(1, Math.min(65535, Math.round(desktopConfig.printer_tcp_port || DEFAULT_TCP_PORT))),
        printer_serial_port: desktopConfig.printer_serial_port.trim(),
        printer_baud_rate: desktopConfig.printer_baud_rate || DEFAULT_SERIAL_BAUD_RATE,
      };
      delete merged.updater_endpoints;
      delete merged.updater_pubkey;
      const saved = await saveDesktopConfig(merged);
      setDesktopConfig(saved);
      setTcpPortText(String(saved.printer_tcp_port || DEFAULT_TCP_PORT));
      setTcpPortWarning('');
      onToast('Konfigurasi desktop berhasil disimpan.', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal menyimpan konfigurasi desktop.';
      onToast(msg, 'error');
    } finally {
      setSavingDesktopConfig(false);
    }
  };

  const handleToggleKioskLive = async () => {
    if (!desktopConfig || togglingKiosk) return;
    const nextEnabled = !(kioskState?.kiosk_mode ?? Boolean(desktopConfig.kiosk_mode));
    if (!nextEnabled && kioskState?.pin_configured) {
      window.dispatchEvent(
        new CustomEvent('fahinex-kiosk-exit-request', {
          detail: { action: 'disable_kiosk' },
        })
      );
      return;
    }
    setTogglingKiosk(true);
    try {
      const updated = await setKioskMode({
        enabled: nextEnabled,
        alwaysOnTop: Boolean(desktopConfig.kiosk_always_on_top),
        hideDecorations: Boolean(desktopConfig.kiosk_hide_decorations),
        shortcutGuard: desktopConfig.kiosk_shortcut_guard !== false,
      });
      setKioskState(updated);
      setDesktopConfig(prev =>
        prev
          ? {
              ...prev,
              kiosk_mode: updated.kiosk_mode,
              kiosk_always_on_top: updated.kiosk_always_on_top,
              kiosk_hide_decorations: updated.kiosk_hide_decorations,
              kiosk_shortcut_guard: updated.kiosk_shortcut_guard,
            }
          : prev
      );
      onToast(
        updated.kiosk_mode
          ? 'Mode Kiosk diaktifkan (tekan Ctrl+Shift+K untuk keluar).'
          : 'Mode Kiosk dinonaktifkan.',
        'info'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal mengubah mode kiosk.';
      onToast(msg, 'error');
    } finally {
      setTogglingKiosk(false);
    }
  };

  const handleCheckAppUpdate = async () => {
    if (checkingUpdate) return;
    setCheckingUpdate(true);
    try {
      const res = await checkAppUpdate();
      setUpdateResult(res);
      if (!res.configured) {
        onToast(res.message || 'Pembaruan otomatis belum dikonfigurasi.', 'info');
      } else if (res.update_available) {
        onToast(`Pembaruan tersedia: v${res.latest_version}.`, 'success');
      } else {
        onToast(res.message || 'Aplikasi sudah versi terbaru.', 'info');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal memeriksa pembaruan aplikasi.';
      onToast(msg, 'error');
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleInstallAppUpdate = async () => {
    if (installingUpdate) return;
    setInstallingUpdate(true);
    try {
      const res = await installAppUpdate();
      onToast(
        res.message ||
          (res.installed
            ? `Pembaruan v${res.version} terpasang. Silakan restart aplikasi.`
            : 'Pembaruan tidak terpasang.'),
        res.installed ? 'success' : 'info'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal memasang pembaruan aplikasi.';
      onToast(msg, 'error');
    } finally {
      setInstallingUpdate(false);
    }
  };

  const handleTestNativePrint = async () => {
    if (testingNativePrint) return;
    setTestingNativePrint(true);
    try {
      const paperCols = effectivePreviewSettings.receipt_paper_width === 80 ? 48 : 32;
      const payload = generateEscPosCommands(
        {
          type: 'warung',
          transaction_code: 'TEST-NATIVE-001',
          cashier: 'Desktop Test',
          items: [
            { name: 'Uji Cetak Native', qty: 1, unit_price: 15000, subtotal: 15000 },
            { name: 'ESC/POS Thermal', qty: 1, unit_price: 10000, subtotal: 10000 },
          ],
          total: 25000,
          payment_method: 'CASH',
          payment_received: 50000,
          change: 25000,
          timestamp: new Date(),
        },
        paperCols,
        effectivePreviewSettings as Partial<typeof settings>,
        { kickCashDrawer: false }
      );
      const result = await printRawEscPosNative(payload, buildDesktopPrinterOverride());
      onToast(`Uji cetak berhasil ke ${result.target} (${result.bytes_written} bytes).`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Uji cetak native gagal.';
      onToast(msg, 'error');
    } finally {
      setTestingNativePrint(false);
    }
  };

  const handleOpenNativeCashDrawer = async () => {
    if (testingCashDrawer) return;
    setTestingCashDrawer(true);
    try {
      const result = await openCashDrawerNative(buildDesktopPrinterOverride());
      onToast(`Pulsa laci kasir terkirim ke ${result.target}.`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal membuka laci kasir.';
      onToast(msg, 'error');
    } finally {
      setTestingCashDrawer(false);
    }
  };

  const handleOpenDesktopLauncher = async () => {
    if (kioskState?.pin_configured && (kioskState.kiosk_mode || desktopConfig?.kiosk_mode)) {
      window.dispatchEvent(
        new CustomEvent('fahinex-kiosk-exit-request', {
          detail: { action: 'open_launcher' },
        })
      );
      return;
    }
    try {
      await openDesktopLauncher();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal membuka pengaturan perangkat.';
      onToast(msg, 'error');
    }
  };

  const updateLocalDevicePref = (patch: Partial<DevicePrintPreferences>) => {
    const next = writeDevicePreferences({ tenantId, outletId }, patch);
    setDevicePrefs(next);
    onToast('Preferensi lokal perangkat ini diperbarui.', 'info');
  };

  const handleQrisFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setFormError('');
    setSavedNotice(false);
    try {
      const dataUrl = await compressQrisImage(file);
      setQrisImageData(dataUrl);
      onToast('Gambar QRIS siap disimpan. Klik Simpan Pengaturan.', 'info');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal memproses gambar QRIS.';
      setFormError(message);
      onToast(message, 'error');
    }
  };

  const effectivePreviewSettings = resolveEffectivePrintSettings(
    {
      ...settings,
      store_name: storeName.trim() || settings.store_name,
      store_address: storeAddress.trim(),
      store_phone: storePhone.trim(),
      receipt_footer: receiptFooter.trim() || settings.receipt_footer,
      print_mode: printMode,
      receipt_paper_width: receiptPaperWidth,
    },
    devicePrefs
  );

  const handleTestPrint = () => {
    printReceipt(
      {
        type: 'warung',
        transaction_code: 'TEST-PRINT-001',
        cashier: 'Owner Test',
        items: [
          { name: 'Contoh Produk 1', qty: 1, unit_price: 15000, subtotal: 15000 },
          { name: 'Contoh Produk 2', qty: 2, unit_price: 5000, subtotal: 10000 },
        ],
        total: 25000,
        payment_method: 'CASH',
        payment_received: 50000,
        change: 25000,
        timestamp: new Date(),
      },
      effectivePreviewSettings
    );
  };

  const isLoyaltyDirty =
    loyaltyLoaded &&
    (loyaltyDraft.enabled !== loyaltySaved.enabled ||
      loyaltyDraft.stamps_target !== loyaltySaved.stamps_target ||
      loyaltyDraft.min_spend_per_stamp !== loyaltySaved.min_spend_per_stamp ||
      loyaltyDraft.reward_discount_amount !== loyaltySaved.reward_discount_amount ||
      loyaltyDraft.earn_on_redemption !== loyaltySaved.earn_on_redemption);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    setSavedNotice(false);
    setTaxRateWarning('');
    setLoyaltyTargetWarning('');
    setLoyaltyRewardWarning('');
    setLoyaltyMinSpendWarning('');
    setSessionHoursWarning('');
    setShiftEarlyWarning('');
    setShiftMinDurationWarning('');

    if (tenantName.trim().length < 2) {
      setFormError('Nama usaha / toko (utama) minimal 2 karakter.');
      document.getElementById('settings-tenant-name')?.focus();
      return;
    }

    if (storeName.trim().length < 2) {
      setFormError('Nama cabang aktif minimal 2 karakter.');
      document.getElementById('settings-store-name')?.focus();
      return;
    }

    const parsedEarlyClose = shiftEarlyCloseThresholdMinutes.trim() === ''
      ? 0
      : Number(shiftEarlyCloseThresholdMinutes);
    if (
      !Number.isInteger(parsedEarlyClose) ||
      parsedEarlyClose < 0 ||
      parsedEarlyClose > MAX_SHIFT_EARLY_CLOSE_MINUTES
    ) {
      const msg = `Toleransi tutup shift lebih awal harus bilangan bulat 0–${MAX_SHIFT_EARLY_CLOSE_MINUTES} menit.`;
      setShiftEarlyWarning(msg);
      setFormError(msg);
      document.getElementById('settings-shift-early-threshold')?.focus();
      return;
    }

    const parsedMinShiftDuration = shiftMinDurationMinutes.trim() === ''
      ? 0
      : Number(shiftMinDurationMinutes);
    if (
      !Number.isInteger(parsedMinShiftDuration) ||
      parsedMinShiftDuration < 0 ||
      parsedMinShiftDuration > MAX_SHIFT_MIN_DURATION_MINUTES
    ) {
      const msg = `Durasi minimal shift harus bilangan bulat 0–${MAX_SHIFT_MIN_DURATION_MINUTES} menit.`;
      setShiftMinDurationWarning(msg);
      setFormError(msg);
      document.getElementById('settings-shift-min-duration')?.focus();
      return;
    }

    if (
      !Number.isInteger(sessionDurationHours) ||
      sessionDurationHours < MIN_STORE_SESSION_HOURS ||
      sessionDurationHours > MAX_STORE_SESSION_HOURS
    ) {
      const msg = `Durasi sesi login harus bilangan bulat antara ${MIN_STORE_SESSION_HOURS} hingga ${MAX_STORE_SESSION_HOURS} jam.`;
      setSessionHoursWarning(msg);
      setFormError(msg);
      document.getElementById('settings-session-hours')?.focus();
      return;
    }

    if (isLoyaltyDirty) {
      if (
        !Number.isInteger(loyaltyDraft.stamps_target) ||
        loyaltyDraft.stamps_target < 2 ||
        loyaltyDraft.stamps_target > 50
      ) {
        const msg = 'Target stempel tukar harus bilangan bulat antara 2 hingga 50.';
        setLoyaltyTargetWarning(msg);
        setFormError(msg);
        document.getElementById('settings-loyalty-target')?.focus();
        return;
      }
      if (!Number.isFinite(loyaltyDraft.reward_discount_amount) || loyaltyDraft.reward_discount_amount <= 0) {
        const msg = 'Nominal potongan hadiah stempel harus lebih dari 0.';
        setLoyaltyRewardWarning(msg);
        setFormError(msg);
        document.getElementById('settings-loyalty-reward')?.focus();
        return;
      }
      if (!Number.isFinite(loyaltyDraft.min_spend_per_stamp) || loyaltyDraft.min_spend_per_stamp < 0) {
        const msg = 'Minimal belanja per stempel tidak boleh negatif.';
        setLoyaltyMinSpendWarning(msg);
        setFormError(msg);
        document.getElementById('settings-loyalty-min-spend')?.focus();
        return;
      }
    }

    const parsedTaxRate = Number(taxRatePct.replace(',', '.'));
    if (
      taxEnabled &&
      (!Number.isFinite(parsedTaxRate) || parsedTaxRate < MIN_TAX_RATE_PCT || parsedTaxRate > MAX_TAX_RATE_PCT)
    ) {
      const msg = `Tarif pajak harus antara ${MIN_TAX_RATE_PCT}% hingga ${MAX_TAX_RATE_PCT}%.`;
      setTaxRateWarning(msg);
      setFormError(msg);
      document.getElementById('settings-tax-rate')?.focus();
      return;
    }

    const criticalChanges: string[] = [];
    if (tenantName.trim() !== settings.tenant_name) criticalChanges.push('Nama Usaha / Toko');
    if (taxEnabled !== settings.tax_enabled) criticalChanges.push('Status Pajak');
    if (Number.isFinite(parsedTaxRate) && parsedTaxRate !== Number(settings.tax_rate_pct)) {
      criticalChanges.push(`Tarif Pajak (${settings.tax_rate_pct}% → ${parsedTaxRate}%)`);
    }
    if (taxInclusive !== (settings.tax_inclusive !== false)) {
      criticalChanges.push('Mode Harga Pajak (Inklusif / Eksklusif)');
    }
    if (splitPaymentEnabled !== settings.split_payment_enabled) {
      criticalChanges.push('Pembayaran Split');
    }
    if (transferPaymentEnabled !== settings.transfer_payment_enabled) {
      criticalChanges.push('Pembayaran Transfer');
    }
    if (idleLockMinutes !== (settings.idle_lock_minutes ?? 0)) {
      criticalChanges.push(`Auto-Lock Layar Kasir (${idleLockMinutes} menit)`);
    }
    if ((shiftClosingTime.trim() || null) !== (settings.shift_closing_time ?? null)) {
      criticalChanges.push('Jadwal Jam Tutup Shift');
    }
    if (
      parsedEarlyClose !==
      (settings.shift_early_close_threshold_minutes ?? DEFAULT_SHIFT_EARLY_CLOSE_MINUTES)
    ) {
      criticalChanges.push('Toleransi Tutup Shift Awal');
    }
    if (parsedMinShiftDuration !== (settings.shift_min_duration_minutes ?? 0)) {
      criticalChanges.push('Durasi Minimal Shift');
    }
    if (loyaltyLoaded && loyaltyDraft.enabled !== loyaltySaved.enabled) {
      criticalChanges.push('Status Program Loyalty / Stempel');
    }

    if (criticalChanges.length > 0) {
      setPendingCriticalSave(criticalChanges);
      return;
    }

    await executeSaveSettings();
  };

  const executeSaveSettings = async () => {
    const parsedEarlyClose = shiftEarlyCloseThresholdMinutes.trim() === ''
      ? 0
      : Number(shiftEarlyCloseThresholdMinutes);
    const parsedMinShiftDuration = shiftMinDurationMinutes.trim() === ''
      ? 0
      : Number(shiftMinDurationMinutes);
    const parsedTaxRate = Number(taxRatePct.replace(',', '.'));

    setSaving(true);
    try {

      const result = await updateSettings({
        tenant_name: tenantName.trim(),
        store_name: storeName.trim(),
        store_subtitle: storeSubtitle.trim(),
        store_address: storeAddress.trim(),
        store_phone: storePhone.trim(),
        qris_nmid: qrisNmid.trim(),
        qris_image_data: qrisImageData,
        receipt_footer: receiptFooter.trim(),
        print_mode: printMode,
        receipt_paper_width: receiptPaperWidth,
        pos_layout_mode: posLayoutMode,
        auto_print_receipt: autoPrintReceipt,
        split_payment_enabled: splitPaymentEnabled,
        transfer_payment_enabled: transferPaymentEnabled,
        session_duration_hours: sessionDurationHours,
        shift_closing_time: shiftClosingTime.trim() ? shiftClosingTime.trim() : null,
        shift_early_close_threshold_minutes: parsedEarlyClose,
        shift_min_duration_minutes: parsedMinShiftDuration,
        idle_lock_minutes: idleLockMinutes,
        tax_enabled: taxEnabled,
        tax_label: taxLabel.trim() || DEFAULT_TAX_LABEL,
        tax_rate_pct: Number.isFinite(parsedTaxRate) ? parsedTaxRate : settings.tax_rate_pct,
        tax_inclusive: taxInclusive,
        store_npwp: storeNpwp.trim(),
      });

      if (!result.ok) {
        setFormError(result.error || 'Gagal menyimpan pengaturan toko.');
        onToast(result.error || 'Gagal menyimpan pengaturan toko.', 'error');
        return;
      }

      void fetchOutlets();
      onOutletsChanged?.();

      if (isLoyaltyDirty) {
        const lRes = await fetch('/api/loyalty/settings', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(loyaltyDraft),
        });
        const lData = await lRes.json().catch(() => ({}));
        if (!lRes.ok || !lData.program) {
          const msg =
            (typeof lData?.error === 'string' ? lData.error : lData?.error?.message) ||
            'Pengaturan toko tersimpan, tetapi gagal menyimpan aturan member stempel.';
          setFormError(msg);
          onToast(msg, 'error');
          return;
        }
        const savedProgram = lData.program as LoyaltyProgramConfig;
        setLoyaltySaved(savedProgram);
        setLoyaltyDraft(savedProgram);
        window.dispatchEvent(new CustomEvent<LoyaltyProgramConfig>(LOYALTY_SETTINGS_EVENT, { detail: savedProgram }));
        try {
          localStorage.setItem(LOYALTY_SETTINGS_STORAGE_KEY, String(Date.now()));
        } catch {
          // Ignore storage write restrictions
        }
      }

      setSavedNotice(true);
      onToast('Pengaturan toko berhasil disimpan.', 'success');
    } catch {
      const msg = 'Koneksi bermasalah saat menyimpan pengaturan.';
      setFormError(msg);
      onToast(msg, 'error');
    } finally {
      setSaving(false);
      setPendingCriticalSave(null);
    }
  };

  const isServerSettingsDirty =
    tenantName.trim() !== settings.tenant_name ||
    storeName.trim() !== settings.store_name ||
    storeSubtitle.trim() !== settings.store_subtitle ||
    storeAddress.trim() !== settings.store_address ||
    storePhone.trim() !== settings.store_phone ||
    qrisNmid.trim() !== settings.qris_nmid ||
    qrisImageData !== settings.qris_image_data ||
    receiptFooter.trim() !== settings.receipt_footer ||
    printMode !== settings.print_mode ||
    receiptPaperWidth !== settings.receipt_paper_width ||
    posLayoutMode !== settings.pos_layout_mode ||
    autoPrintReceipt !== settings.auto_print_receipt ||
    splitPaymentEnabled !== settings.split_payment_enabled ||
    transferPaymentEnabled !== settings.transfer_payment_enabled ||
    sessionDurationHours !== settings.session_duration_hours ||
    (shiftClosingTime.trim() || null) !== (settings.shift_closing_time ?? null) ||
    Number(shiftEarlyCloseThresholdMinutes || 0) !== (settings.shift_early_close_threshold_minutes ?? DEFAULT_SHIFT_EARLY_CLOSE_MINUTES) ||
    Number(shiftMinDurationMinutes || 0) !== (settings.shift_min_duration_minutes ?? 0) ||
    idleLockMinutes !== (settings.idle_lock_minutes ?? 0) ||
    taxEnabled !== settings.tax_enabled ||
    (taxLabel.trim() || DEFAULT_TAX_LABEL) !== (settings.tax_label || DEFAULT_TAX_LABEL) ||
    Number(taxRatePct.replace(',', '.')) !== Number(settings.tax_rate_pct) ||
    taxInclusive !== (settings.tax_inclusive !== false) ||
    storeNpwp.trim() !== (settings.store_npwp || '') ||
    isLoyaltyDirty;

  return (
    <section
      id="store-settings-tab"
      aria-labelledby="store-settings-heading"
      className="flex-1 bg-surface-container-low rounded-xl border border-outline-variant p-4 sm:p-6 overflow-y-auto h-full w-full"
    >
      <div className="max-w-2xl mx-auto flex flex-col gap-5">
        <header className="flex items-start justify-between gap-3 border-b border-outline-variant pb-4">
          <div>
            <h2 id="store-settings-heading" className="font-heading text-base sm:text-lg font-semibold text-on-surface">
              Pengaturan Toko &amp; Operasional
            </h2>
            <p className="text-xs text-on-surface-variant mt-0.5">
              Identitas usaha, metode bayar, QRIS, printer, durasi sesi login, cabang, dan privasi data.
            </p>
          </div>
          {loading && <Loader2 size={16} className="animate-spin text-on-surface-variant shrink-0 mt-1" />}
        </header>

        {formError && (
          <div role="alert" className="flex items-center gap-2.5 bg-error-container text-on-error-container border border-error/25 rounded-xl px-4 py-3 text-xs font-semibold">
            <AlertCircle size={16} className="shrink-0" aria-hidden="true" />
            <span>{formError}</span>
          </div>
        )}

        {savedNotice && !formError && (
          <div role="status" className="flex items-center gap-2.5 bg-success-container text-on-success-container border border-success/25 rounded-xl px-4 py-3 text-xs font-semibold">
            <CheckCircle2 size={16} className="shrink-0" aria-hidden="true" />
            <span>Perubahan tersimpan dan langsung aktif di seluruh halaman kasir.</span>
          </div>
        )}

        {/* Subscription Plan & Quota Card (read-only, decoupled from settings form save) */}
        <section
          id="subscription-plan-card"
          aria-labelledby="subscription-plan-heading"
          className="bg-surface-container-lowest border border-outline-variant rounded-xl p-4 sm:p-5 flex flex-col gap-3.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3
              id="subscription-plan-heading"
              className="text-xs font-semibold text-on-surface flex items-center gap-1.5"
            >
              <BadgeCheck size={14} className="text-signal-teal" aria-hidden="true" />
              <span>Paket &amp; Masa Aktif Langganan</span>
            </h3>
            {subscriptionInfo && (
              <span
                className={`px-2 py-0.5 rounded-md border text-[0.6875rem] font-semibold ${SUBSCRIPTION_STATE_META[subscriptionInfo.state].badgeClass}`}
              >
                {SUBSCRIPTION_STATE_META[subscriptionInfo.state].label}
              </span>
            )}
          </div>

          {loadingSubscription ? (
            <div className="flex items-center gap-2 text-xs text-on-surface-variant py-1">
              <Loader2 size={14} className="animate-spin" aria-hidden="true" />
              <span>Memuat informasi paket langganan...</span>
            </div>
          ) : subscriptionLoadError && !subscriptionInfo ? (
            <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-error/25 bg-error-container/50 text-on-error-container px-3 py-2 text-xs">
              <span className="font-medium">{subscriptionLoadError}</span>
              <button
                type="button"
                onClick={() => void fetchSubscription()}
                className="px-2.5 py-1 rounded-md bg-surface-container-lowest/90 hover:bg-surface-container-lowest border border-outline-variant text-on-surface font-semibold cursor-pointer"
              >
                Muat Ulang
              </button>
            </div>
          ) : !subscriptionInfo ? (
            <p className="text-xs text-on-surface-variant">
              Informasi paket langganan belum tersedia saat ini.
            </p>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="p-3 rounded-lg bg-surface-dim border border-outline-variant flex flex-col gap-0.5">
                  <span className="text-[0.6875rem] text-on-surface-variant">Paket aktif</span>
                  <span className="font-heading text-sm font-semibold text-on-surface">
                    {subscriptionInfo.plan_label}
                  </span>
                </div>
                <div className="p-3 rounded-lg bg-surface-dim border border-outline-variant flex flex-col gap-0.5">
                  <span className="text-[0.6875rem] text-on-surface-variant">Masa aktif</span>
                  <span className="font-semibold text-on-surface tabular-nums">
                    {formatSubscriptionDate(subscriptionInfo.expires_at)}
                  </span>
                  {subscriptionInfo.days_remaining !== null && (
                    <span className="text-[0.6875rem] text-on-surface-variant tabular-nums">
                      {subscriptionInfo.state === 'grace'
                        ? `Masa tenggang s.d. ${formatSubscriptionDate(subscriptionInfo.grace_ends_at)}`
                        : `${subscriptionInfo.days_remaining} hari tersisa`}
                    </span>
                  )}
                </div>
              </div>

              {usageInfo && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  {(() => {
                    const outletMax = subscriptionInfo.limits.max_outlets;
                    const outletPct = getQuotaPercent(usageInfo.outlets, outletMax);
                    const staffMax = subscriptionInfo.limits.max_staff;
                    const staffPct = getQuotaPercent(usageInfo.staff, staffMax);
                    return (
                      <>
                        <div className="flex flex-col gap-1.5">
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-on-surface-variant">Cabang</span>
                            <span className="font-mono font-semibold text-on-surface tabular-nums">
                              {usageInfo.outlets} / {outletMax}
                            </span>
                          </div>
                          <div
                            role="progressbar"
                            aria-label="Kuota cabang"
                            aria-valuenow={usageInfo.outlets}
                            aria-valuemin={0}
                            aria-valuemax={outletMax}
                            className="h-2 w-full rounded-full bg-surface-container-high overflow-hidden"
                          >
                            <div
                              className={`h-full rounded-full transition-all ${
                                usageInfo.outlets >= outletMax ? 'bg-warning' : 'bg-signal-teal'
                              }`}
                              style={{ width: `${outletPct}%` }}
                            />
                          </div>
                        </div>

                        <div className="flex flex-col gap-1.5">
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-on-surface-variant">Karyawan</span>
                            <span className="font-mono font-semibold text-on-surface tabular-nums">
                              {usageInfo.staff} / {staffMax}
                            </span>
                          </div>
                          <div
                            role="progressbar"
                            aria-label="Kuota karyawan"
                            aria-valuenow={usageInfo.staff}
                            aria-valuemin={0}
                            aria-valuemax={staffMax}
                            className="h-2 w-full rounded-full bg-surface-container-high overflow-hidden"
                          >
                            <div
                              className={`h-full rounded-full transition-all ${
                                usageInfo.staff >= staffMax ? 'bg-warning' : 'bg-signal-teal'
                              }`}
                              style={{ width: `${staffPct}%` }}
                            />
                          </div>
                        </div>
                      </>
                    );
                  })()}
                </div>
              )}
            </>
          )}
        </section>

        <form onSubmit={handleSubmit} className="flex flex-col gap-6" noValidate>
          {/* Identity Fieldset */}
          <fieldset className="bg-surface-container-lowest border border-outline-variant rounded-xl p-4 sm:p-5 flex flex-col gap-4">
            <legend className="px-2 text-xs font-semibold text-on-surface flex items-center gap-1.5">
              <Store size={14} className="text-on-surface-variant" aria-hidden="true" />
              Identitas usaha
            </legend>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="settings-tenant-name" className="text-xs font-semibold text-on-surface">
                Nama Usaha / Toko (Utama) <span aria-hidden="true" className="text-error">*</span>
              </label>
              <input
                id="settings-tenant-name"
                name="tenant_name"
                type="text"
                autoComplete="organization"
                required
                minLength={2}
                maxLength={STORE_SETTINGS_LIMITS.tenant_name}
                value={tenantName}
                onChange={e => { setTenantName(e.target.value); setFormError(''); setSavedNotice(false); }}
                aria-describedby="settings-tenant-name-hint"
                placeholder="Contoh: Toko Berkah Jaya"
                className="min-h-[44px] bg-surface-dim border border-outline-variant rounded-lg px-3.5 py-2.5 text-sm text-on-surface focus:border-primary outline-none transition-colors"
                disabled={saving}
              />
              <span id="settings-tenant-name-hint" className="text-[0.6875rem] text-on-surface-variant">
                Tersinkron ke identitas usaha &amp; Platform Admin.
              </span>
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="settings-store-name" className="text-xs font-semibold text-on-surface">
                Nama Cabang Aktif <span aria-hidden="true" className="text-error">*</span>
              </label>
              <input
                id="settings-store-name"
                name="store_name"
                type="text"
                required
                minLength={2}
                maxLength={STORE_SETTINGS_LIMITS.store_name}
                value={storeName}
                onChange={e => { setStoreName(e.target.value); setFormError(''); setSavedNotice(false); }}
                aria-invalid={formError.toLowerCase().includes('nama cabang') ? 'true' : 'false'}
                aria-describedby="settings-store-name-hint"
                placeholder="Contoh: Cabang Sudirman, Outlet Pusat"
                className="min-h-[44px] bg-surface-dim border border-outline-variant rounded-lg px-3.5 py-2.5 text-sm text-on-surface focus:border-primary outline-none transition-colors"
                disabled={saving}
              />
              <span id="settings-store-name-hint" className="text-[0.6875rem] text-on-surface-variant">
                Tampil di header cabang aktif, struk belanja, dan ekspor laporan Excel cabang ini.
              </span>
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="settings-store-subtitle" className="text-xs font-semibold text-on-surface">
                Subjudul / Kategori Usaha
              </label>
              <input
                id="settings-store-subtitle"
                name="store_subtitle"
                type="text"
                maxLength={STORE_SETTINGS_LIMITS.store_subtitle}
                value={storeSubtitle}
                onChange={e => { setStoreSubtitle(e.target.value); setSavedNotice(false); }}
                placeholder="Contoh: Minimarket & Sembako, Kafe & Bakery"
                className="min-h-[44px] bg-surface-dim border border-outline-variant rounded-lg px-3.5 py-2.5 text-sm text-on-surface focus:border-primary outline-none transition-colors"
                disabled={saving}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="settings-store-address" className="text-xs font-semibold text-on-surface">
                Alamat Toko
              </label>
              <textarea
                id="settings-store-address"
                name="store_address"
                autoComplete="street-address"
                rows={2}
                maxLength={STORE_SETTINGS_LIMITS.store_address}
                value={storeAddress}
                onChange={e => { setStoreAddress(e.target.value); setSavedNotice(false); }}
                placeholder="Jl. Merdeka No. 12, Kel. Sukamaju, Kec. Pusat"
                className="bg-surface-dim border border-outline-variant rounded-lg px-3.5 py-2.5 text-sm text-on-surface focus:border-primary outline-none transition-colors resize-y"
                disabled={saving}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="settings-store-phone" className="text-xs font-semibold text-on-surface">
                Nomor Telepon / WhatsApp Toko
              </label>
              <input
                id="settings-store-phone"
                name="store_phone"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                maxLength={STORE_SETTINGS_LIMITS.store_phone}
                value={storePhone}
                onChange={e => { setStorePhone(e.target.value); setSavedNotice(false); }}
                placeholder="0812xxxxxxxx"
                className="min-h-[44px] bg-surface-dim border border-outline-variant rounded-lg px-3.5 py-2.5 text-sm font-mono text-on-surface focus:border-primary outline-none transition-colors"
                disabled={saving}
              />
            </div>
          </fieldset>

          {/* Default Cashier Layout Mode Fieldset */}
          <fieldset className="bg-surface-container-lowest border border-outline-variant rounded-xl p-4 sm:p-5 flex flex-col gap-3">
            <legend className="px-2 text-xs font-semibold text-on-surface flex items-center gap-1.5">
              <LayoutGrid size={14} className="text-on-surface-variant" aria-hidden="true" />
              Tipe tampilan kasir default
            </legend>
            <p className="text-[0.6875rem] text-on-surface-variant leading-relaxed">
              Pilih tampilan utama saat kasir membuka halaman transaksi. Setiap perangkat tetap bisa berganti cepat lewat tombol <strong>Retail | Katalog</strong> di layar kasir.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5" role="radiogroup" aria-label="Tipe tampilan kasir default">
              <label
                htmlFor="pos-layout-retail"
                className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${
                  posLayoutMode === 'retail'
                    ? 'bg-primary-container/50 border-signal-teal text-on-surface'
                    : 'bg-surface-dim border-outline-variant text-on-surface-variant hover:border-outline'
                }`}
              >
                <input
                  id="pos-layout-retail"
                  type="radio"
                  name="pos_layout_mode"
                  value="retail"
                  checked={posLayoutMode === 'retail'}
                  onChange={() => { setPosLayoutMode('retail'); setSavedNotice(false); }}
                  disabled={saving}
                  className="mt-0.5 w-4 h-4 accent-primary cursor-pointer shrink-0"
                />
                <span className="flex flex-col gap-0.5">
                  <span className="text-xs font-semibold text-on-surface inline-flex items-center gap-1.5">
                    <List size={13} aria-hidden="true" />
                    Retail / Kelontong
                  </span>
                  <span className="text-[0.6875rem] text-on-surface-variant leading-snug">
                    Fokus scan barcode cepat &amp; tabel keranjang penuh. Cocok untuk toko kelontong, minimarket, dan grosir.
                  </span>
                </span>
              </label>

              <label
                htmlFor="pos-layout-catalog"
                className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${
                  posLayoutMode === 'catalog'
                    ? 'bg-primary-container/50 border-signal-teal text-on-surface'
                    : 'bg-surface-dim border-outline-variant text-on-surface-variant hover:border-outline'
                }`}
              >
                <input
                  id="pos-layout-catalog"
                  type="radio"
                  name="pos_layout_mode"
                  value="catalog"
                  checked={posLayoutMode === 'catalog'}
                  onChange={() => { setPosLayoutMode('catalog'); setSavedNotice(false); }}
                  disabled={saving}
                  className="mt-0.5 w-4 h-4 accent-primary cursor-pointer shrink-0"
                />
                <span className="flex flex-col gap-0.5">
                  <span className="text-xs font-semibold text-on-surface inline-flex items-center gap-1.5">
                    <LayoutGrid size={13} aria-hidden="true" />
                    Katalog Visual / F&amp;B
                  </span>
                  <span className="text-[0.6875rem] text-on-surface-variant leading-snug">
                    Grid kartu foto produk 4:3 + filter kategori 1-tap. Cocok untuk kafe, restoran, bakery, dan butik.
                  </span>
                </span>
              </label>
            </div>
          </fieldset>

          {/* Payment Methods Fieldset */}
          <fieldset className="bg-surface-container-lowest border border-outline-variant rounded-xl p-4 sm:p-5 flex flex-col gap-3.5">
            <legend className="px-2 text-xs font-semibold text-on-surface flex items-center gap-1.5">
              <CreditCard size={14} className="text-on-surface-variant" aria-hidden="true" />
              Metode pembayaran kasir
            </legend>

            <p className="text-[0.6875rem] text-on-surface-variant leading-relaxed">
              <strong>Tunai</strong> dan <strong>QRIS</strong> selalu aktif sebagai metode utama. Aktifkan metode tambahan di bawah ini sesuai kebijakan operasional outlet Anda.
            </p>

            <label
              htmlFor="settings-split-payment"
              className="flex items-center justify-between gap-4 p-3 rounded-lg bg-surface-dim border border-outline-variant cursor-pointer min-h-[44px]"
            >
              <span className="flex flex-col min-w-0">
                <span className="text-xs font-semibold text-on-surface">
                  Pembayaran Split (Tunai + QRIS)
                </span>
                <span className="text-[0.6875rem] text-on-surface-variant mt-0.5">
                  Izinkan kasir membagi satu transaksi ke sebagian Tunai dan sebagian QRIS.
                </span>
              </span>
              <input
                id="settings-split-payment"
                name="split_payment_enabled"
                type="checkbox"
                role="switch"
                aria-checked={splitPaymentEnabled}
                checked={splitPaymentEnabled}
                onChange={e => { setSplitPaymentEnabled(e.target.checked); setSavedNotice(false); }}
                disabled={saving}
                className="fahinex-switch shrink-0"
              />
            </label>

            <label
              htmlFor="settings-transfer-payment"
              className="flex items-center justify-between gap-4 p-3 rounded-lg bg-surface-dim border border-outline-variant cursor-pointer min-h-[44px]"
            >
              <span className="flex flex-col min-w-0">
                <span className="text-xs font-semibold text-on-surface">
                  Pembayaran Transfer Bank / EDC
                </span>
                <span className="text-[0.6875rem] text-on-surface-variant mt-0.5">
                  Tampilkan opsi Transfer Bank atau kartu debit/kredit mesin EDC di layar kasir.
                </span>
              </span>
              <input
                id="settings-transfer-payment"
                name="transfer_payment_enabled"
                type="checkbox"
                role="switch"
                aria-checked={transferPaymentEnabled}
                checked={transferPaymentEnabled}
                onChange={e => { setTransferPaymentEnabled(e.target.checked); setSavedNotice(false); }}
                disabled={saving}
                className="fahinex-switch shrink-0"
              />
            </label>
          </fieldset>

          {/* Optional Tax (PPN / PB1 / Non-PKP) Fieldset */}
          <fieldset className="bg-surface-container-lowest border border-outline-variant rounded-xl p-4 sm:p-5 flex flex-col gap-3.5">
            <legend className="px-2 text-xs font-semibold text-on-surface flex items-center gap-1.5">
              <ReceiptText size={14} className="text-on-surface-variant" aria-hidden="true" />
              Pajak transaksi (PPN / PB1 — Opsional)
            </legend>

            <label
              htmlFor="settings-tax-enabled"
              className="flex items-center justify-between gap-4 p-3 rounded-lg bg-surface-dim border border-outline-variant cursor-pointer min-h-[44px]"
            >
              <span className="flex flex-col min-w-0">
                <span className="text-xs font-semibold text-on-surface">
                  Aktifkan pajak pada checkout &amp; struk
                </span>
                <span className="text-[0.6875rem] text-on-surface-variant mt-0.5">
                  Biarkan nonaktif untuk warung atau toko Non-PKP agar tampilan kasir tetap sederhana.
                </span>
              </span>
              <input
                id="settings-tax-enabled"
                name="tax_enabled"
                type="checkbox"
                role="switch"
                aria-checked={taxEnabled}
                checked={taxEnabled}
                onChange={e => {
                  setTaxEnabled(e.target.checked);
                  setSavedNotice(false);
                }}
                disabled={saving}
                className="fahinex-switch shrink-0"
              />
            </label>

            {taxEnabled && (
              <div className="flex flex-col gap-3 pt-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[0.6875rem] text-on-surface-variant font-medium">Preset cepat:</span>
                  {TAX_RATE_PRESETS.map(preset => {
                    const active =
                      taxLabel.trim().toUpperCase() === preset.label &&
                      Number(taxRatePct.replace(',', '.')) === preset.rate;
                    return (
                      <button
                        key={preset.hint}
                        type="button"
                        aria-pressed={active}
                        onClick={() => {
                          setTaxLabel(preset.label);
                          setTaxRatePct(String(preset.rate));
                          setTaxRateWarning('');
                          setSavedNotice(false);
                        }}
                        disabled={saving}
                        className={`px-2.5 py-1 rounded-md border text-[0.6875rem] font-semibold transition-colors cursor-pointer ${
                          active
                            ? 'bg-primary-container text-on-primary-container border-signal-teal/40'
                            : 'bg-surface-dim text-on-surface-variant border-outline-variant hover:text-on-surface'
                        }`}
                      >
                        {preset.hint}
                      </button>
                    );
                  })}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="flex flex-col gap-1">
                    <label htmlFor="settings-tax-label" className="text-xs font-medium text-on-surface-variant">
                      Label pajak
                    </label>
                    <input
                      id="settings-tax-label"
                      name="tax_label"
                      type="text"
                      maxLength={MAX_TAX_LABEL_LENGTH}
                      value={taxLabel}
                      onChange={e => {
                        setTaxLabel(e.target.value);
                        setSavedNotice(false);
                      }}
                      disabled={saving}
                      placeholder="PPN"
                      className="w-full bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-xs text-on-surface focus:border-primary outline-none"
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <label htmlFor="settings-tax-rate" className="text-xs font-medium text-on-surface-variant">
                      Tarif (%)
                    </label>
                    <input
                      id="settings-tax-rate"
                      name="tax_rate_pct"
                      type="text"
                      inputMode="decimal"
                      aria-invalid={taxRateWarning ? 'true' : undefined}
                      aria-describedby={taxRateWarning ? 'settings-tax-rate-help settings-tax-rate-error' : 'settings-tax-rate-help'}
                      value={taxRatePct}
                      onChange={e => {
                        const res = sanitizeNumericFieldInput(e.target.value, {
                          kind: 'quantity',
                          allowDecimal: true,
                          previousValue: taxRatePct,
                        });
                        setTaxRatePct(res.digits);
                        setTaxRateWarning(res.warning ?? '');
                        if (res.warning) {
                          setFormError(res.warning);
                        } else {
                          setFormError('');
                          setSavedNotice(false);
                        }
                      }}
                      disabled={saving}
                      placeholder="11"
                      className="w-full bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-xs font-mono text-on-surface focus:border-primary outline-none"
                    />
                    {taxRateWarning && (
                      <p id="settings-tax-rate-error" role="alert" className="flex items-start gap-1 text-[0.6875rem] text-error font-medium">
                        <AlertCircle size={12} className="shrink-0 mt-0.5" aria-hidden="true" />
                        <span>{taxRateWarning}</span>
                      </p>
                    )}
                    <span id="settings-tax-rate-help" className="text-[0.6875rem] text-on-surface-variant">
                      Rentang {MIN_TAX_RATE_PCT}–{MAX_TAX_RATE_PCT}%.
                    </span>
                  </div>
                  <div className="flex flex-col gap-1">
                    <label htmlFor="settings-store-npwp" className="text-xs font-medium text-on-surface-variant">
                      NPWP (Opsional)
                    </label>
                    <input
                      id="settings-store-npwp"
                      name="store_npwp"
                      type="text"
                      maxLength={MAX_STORE_NPWP_LENGTH}
                      value={storeNpwp}
                      onChange={e => {
                        setStoreNpwp(e.target.value);
                        setSavedNotice(false);
                      }}
                      disabled={saving}
                      placeholder="00.000.000.0-000.000"
                      className="w-full bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-xs font-mono text-on-surface focus:border-primary outline-none"
                    />
                  </div>
                </div>

                <fieldset className="flex flex-col gap-2">
                  <legend className="text-xs font-medium text-on-surface-variant mb-1">
                    Cara perhitungan harga
                  </legend>
                  <label className="flex items-start gap-2.5 p-2.5 rounded-lg bg-surface-dim border border-outline-variant cursor-pointer">
                    <input
                      type="radio"
                      name="tax_inclusive"
                      checked={taxInclusive}
                      onChange={() => {
                        setTaxInclusive(true);
                        setSavedNotice(false);
                      }}
                      disabled={saving}
                      className="mt-0.5 accent-primary"
                    />
                    <span className="flex flex-col text-xs">
                      <span className="font-semibold text-on-surface">Harga sudah termasuk pajak (Inklusif)</span>
                      <span className="text-[0.6875rem] text-on-surface-variant">
                        Total tagihan tidak berubah; DPP &amp; pajak dipisahkan otomatis di struk dan laporan.
                      </span>
                    </span>
                  </label>
                  <label className="flex items-start gap-2.5 p-2.5 rounded-lg bg-surface-dim border border-outline-variant cursor-pointer">
                    <input
                      type="radio"
                      name="tax_inclusive"
                      checked={!taxInclusive}
                      onChange={() => {
                        setTaxInclusive(false);
                        setSavedNotice(false);
                      }}
                      disabled={saving}
                      className="mt-0.5 accent-primary"
                    />
                    <span className="flex flex-col text-xs">
                      <span className="font-semibold text-on-surface">Pajak ditambahkan saat bayar (Eksklusif)</span>
                      <span className="text-[0.6875rem] text-on-surface-variant">
                        Umum untuk kafe &amp; restoran — pajak ditambahkan di atas subtotal setelah diskon.
                      </span>
                    </span>
                  </label>
                </fieldset>
              </div>
            )}
          </fieldset>

          {/* Optional Loyalty Stamp CRM Fieldset */}
          <fieldset className="bg-surface-container-lowest border border-outline-variant rounded-xl p-4 sm:p-5 flex flex-col gap-3.5">
            <legend className="px-2 text-xs font-semibold text-on-surface flex items-center gap-1.5">
              <Award size={14} className="text-on-surface-variant" aria-hidden="true" />
              Program member &amp; kartu stempel (Opsional)
            </legend>

            <label
              htmlFor="settings-loyalty-enabled"
              className="flex items-center justify-between gap-4 p-3 rounded-lg bg-surface-dim border border-outline-variant cursor-pointer min-h-[44px]"
            >
              <span className="flex flex-col min-w-0">
                <span className="text-xs font-semibold text-on-surface">
                  Aktifkan fitur member &amp; kartu stempel
                </span>
                <span className="text-[0.6875rem] text-on-surface-variant mt-0.5">
                  Jika dinonaktifkan, pilihan member stempel di Kasir dan menu Member &amp; Stempel di Admin disembunyikan tanpa menghapus data member yang sudah ada.
                </span>
              </span>
              <input
                id="settings-loyalty-enabled"
                name="loyalty_enabled"
                type="checkbox"
                role="switch"
                aria-checked={loyaltyDraft.enabled}
                checked={loyaltyDraft.enabled}
                onChange={e => {
                  const checked = e.target.checked;
                  setLoyaltyDraft(prev => ({ ...prev, enabled: checked }));
                  setSavedNotice(false);
                }}
                disabled={saving || !loyaltyLoaded}
                className="fahinex-switch shrink-0"
              />
            </label>

            {loyaltyDraft.enabled && (
              <div className="flex flex-col gap-3 pt-1">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="settings-loyalty-target" className="text-xs font-semibold text-on-surface">
                      Target Stempel (2–50)
                    </label>
                    <input
                      id="settings-loyalty-target"
                      name="loyalty_stamps_target"
                      type="text"
                      inputMode="numeric"
                      aria-invalid={loyaltyTargetWarning ? 'true' : undefined}
                      aria-describedby={loyaltyTargetWarning ? 'settings-loyalty-target-error' : undefined}
                      value={String(loyaltyDraft.stamps_target)}
                      onChange={e => {
                        const res = sanitizeNumericFieldInput(e.target.value, {
                          kind: 'quantity',
                          previousValue: String(loyaltyDraft.stamps_target),
                        });
                        if (res.warning) {
                          const msg = res.hadNegativeSign
                            ? 'Target stempel tidak boleh negatif (minus).'
                            : 'Target stempel hanya boleh berisi angka bulat (2–50).';
                          setLoyaltyTargetWarning(msg);
                          setFormError(msg);
                          return;
                        }
                        const parsed = parseInt(res.digits, 10);
                        setLoyaltyTargetWarning('');
                        setFormError('');
                        setLoyaltyDraft(prev => ({
                          ...prev,
                          stamps_target: Number.isFinite(parsed) ? parsed : 2,
                        }));
                        setSavedNotice(false);
                      }}
                      disabled={saving || !loyaltyLoaded}
                      className="min-h-[44px] bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-sm font-mono font-semibold text-on-surface focus:border-primary outline-none tabular-nums"
                    />
                    {loyaltyTargetWarning && (
                      <p id="settings-loyalty-target-error" role="alert" className="flex items-start gap-1 text-[0.6875rem] text-error font-medium">
                        <AlertCircle size={12} className="shrink-0 mt-0.5" aria-hidden="true" />
                        <span>{loyaltyTargetWarning}</span>
                      </p>
                    )}
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="settings-loyalty-reward" className="text-xs font-semibold text-on-surface">
                      Potongan Hadiah (Rp)
                    </label>
                    <div className="relative">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-medium text-on-surface-variant pointer-events-none">
                        Rp
                      </span>
                      <input
                        id="settings-loyalty-reward"
                        name="loyalty_reward_discount_amount"
                        type="text"
                        inputMode="numeric"
                        aria-invalid={loyaltyRewardWarning ? 'true' : undefined}
                        aria-describedby={loyaltyRewardWarning ? 'settings-loyalty-reward-error' : undefined}
                        value={
                          loyaltyDraft.reward_discount_amount > 0
                            ? loyaltyDraft.reward_discount_amount.toLocaleString('id-ID')
                            : ''
                        }
                        onChange={e => {
                          const prevValue =
                            loyaltyDraft.reward_discount_amount > 0
                              ? String(loyaltyDraft.reward_discount_amount)
                              : '';
                          const res = sanitizeNumericFieldInput(e.target.value, {
                            kind: 'currency',
                            previousValue: prevValue,
                          });
                          if (res.warning) {
                            const msg = res.hadNegativeSign
                              ? 'Potongan hadiah stempel tidak boleh negatif.'
                              : 'Potongan hadiah stempel hanya boleh berisi angka.';
                            setLoyaltyRewardWarning(msg);
                            setFormError(msg);
                            return;
                          }
                          setLoyaltyRewardWarning('');
                          setFormError('');
                          setLoyaltyDraft(prev => ({ ...prev, reward_discount_amount: Number(res.digits) || 0 }));
                          setSavedNotice(false);
                        }}
                        placeholder="5.000"
                        disabled={saving || !loyaltyLoaded}
                        className="w-full min-h-[44px] bg-surface-dim border border-outline-variant rounded-lg pl-9 pr-3 py-2 text-sm font-mono font-semibold text-on-surface focus:border-primary outline-none tabular-nums"
                      />
                    </div>
                    {loyaltyRewardWarning && (
                      <p id="settings-loyalty-reward-error" role="alert" className="flex items-start gap-1 text-[0.6875rem] text-error font-medium">
                        <AlertCircle size={12} className="shrink-0 mt-0.5" aria-hidden="true" />
                        <span>{loyaltyRewardWarning}</span>
                      </p>
                    )}
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="settings-loyalty-min-spend" className="text-xs font-semibold text-on-surface">
                      Min. Belanja / Stempel
                    </label>
                    <div className="relative">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-medium text-on-surface-variant pointer-events-none">
                        Rp
                      </span>
                      <input
                        id="settings-loyalty-min-spend"
                        name="loyalty_min_spend_per_stamp"
                        type="text"
                        inputMode="numeric"
                        aria-invalid={loyaltyMinSpendWarning ? 'true' : undefined}
                        aria-describedby={loyaltyMinSpendWarning ? 'settings-loyalty-min-spend-error' : undefined}
                        value={
                          loyaltyDraft.min_spend_per_stamp >= 0
                            ? loyaltyDraft.min_spend_per_stamp.toLocaleString('id-ID')
                            : ''
                        }
                        onChange={e => {
                          const prevValue =
                            loyaltyDraft.min_spend_per_stamp >= 0
                              ? String(loyaltyDraft.min_spend_per_stamp)
                              : '';
                          const res = sanitizeNumericFieldInput(e.target.value, {
                            kind: 'currency',
                            previousValue: prevValue,
                          });
                          if (res.warning) {
                            const msg = res.hadNegativeSign
                              ? 'Minimal belanja per stempel tidak boleh negatif.'
                              : 'Minimal belanja per stempel hanya boleh berisi angka.';
                            setLoyaltyMinSpendWarning(msg);
                            setFormError(msg);
                            return;
                          }
                          setLoyaltyMinSpendWarning('');
                          setFormError('');
                          setLoyaltyDraft(prev => ({ ...prev, min_spend_per_stamp: Number(res.digits) || 0 }));
                          setSavedNotice(false);
                        }}
                        placeholder="10.000"
                        disabled={saving || !loyaltyLoaded}
                        className="w-full min-h-[44px] bg-surface-dim border border-outline-variant rounded-lg pl-9 pr-3 py-2 text-sm font-mono font-semibold text-on-surface focus:border-primary outline-none tabular-nums"
                      />
                    </div>
                    {loyaltyMinSpendWarning && (
                      <p id="settings-loyalty-min-spend-error" role="alert" className="flex items-start gap-1 text-[0.6875rem] text-error font-medium">
                        <AlertCircle size={12} className="shrink-0 mt-0.5" aria-hidden="true" />
                        <span>{loyaltyMinSpendWarning}</span>
                      </p>
                    )}
                  </div>
                </div>

                <label
                  htmlFor="settings-loyalty-earn-on-redeem"
                  className="flex items-center justify-between gap-4 p-3 rounded-lg bg-surface-dim border border-outline-variant cursor-pointer min-h-[44px]"
                >
                  <span className="flex flex-col min-w-0">
                    <span className="text-xs font-semibold text-on-surface">
                      Tetap dapat stempel saat tukar hadiah
                    </span>
                    <span className="text-[0.6875rem] text-on-surface-variant mt-0.5">
                      Default nonaktif agar transaksi penukaran hadiah tidak otomatis menambah stempel baru.
                    </span>
                  </span>
                  <input
                    id="settings-loyalty-earn-on-redeem"
                    name="loyalty_earn_on_redemption"
                    type="checkbox"
                    role="switch"
                    aria-checked={loyaltyDraft.earn_on_redemption}
                    checked={loyaltyDraft.earn_on_redemption}
                    onChange={e => {
                      const checked = e.target.checked;
                      setLoyaltyDraft(prev => ({ ...prev, earn_on_redemption: checked }));
                      setSavedNotice(false);
                    }}
                    disabled={saving || !loyaltyLoaded}
                    className="fahinex-switch shrink-0"
                  />
                </label>
              </div>
            )}
          </fieldset>

          {/* QRIS Fieldset */}
          <fieldset className="bg-surface-container-lowest border border-outline-variant rounded-xl p-4 sm:p-5 flex flex-col gap-4">
            <legend className="px-2 text-xs font-semibold text-on-surface flex items-center gap-1.5">
              <QrCode size={14} className="text-on-surface-variant" aria-hidden="true" />
              Pembayaran QRIS merchant
            </legend>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="settings-qris-nmid" className="text-xs font-semibold text-on-surface">
                NMID QRIS Merchant (Opsional)
              </label>
              <input
                id="settings-qris-nmid"
                name="qris_nmid"
                type="text"
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
                maxLength={STORE_SETTINGS_LIMITS.qris_nmid}
                value={qrisNmid}
                onChange={e => { setQrisNmid(e.target.value); setSavedNotice(false); }}
                placeholder="ID1020xxxxxxxxxx"
                className="min-h-[44px] bg-surface-dim border border-outline-variant rounded-lg px-3.5 py-2.5 text-sm font-mono text-on-surface focus:border-primary outline-none transition-colors"
                disabled={saving}
              />
            </div>

            <div className="flex flex-col gap-2">
              <span className="text-xs font-semibold text-on-surface">
                Gambar QRIS Statis (Opsional)
              </span>
              <p className="text-[0.6875rem] text-on-surface-variant">
                Unggah gambar QRIS merchant Anda (PNG/JPG/WebP) agar langsung tampil di layar pembayaran QRIS untuk di-scan pelanggan.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                {qrisImageData && (
                  <div className="p-2 rounded-xl bg-white border border-outline-variant shrink-0">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={qrisImageData}
                      alt="Pratinjau QRIS statis merchant"
                      className="w-24 h-24 object-contain"
                    />
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    id="store-qris-file"
                    name="qris_image_file"
                    ref={qrisFileRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={handleQrisFileChange}
                    className="hidden"
                    aria-label="Pilih file gambar QRIS"
                  />
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => qrisFileRef.current?.click()}
                    className="min-h-[40px] px-3.5 py-2 rounded-lg bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-xs font-semibold text-on-surface flex items-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <Upload size={14} aria-hidden="true" />
                    <span>{qrisImageData ? 'Ganti Gambar QRIS' : 'Unggah Gambar QRIS'}</span>
                  </button>
                  {qrisImageData && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => { setQrisImageData(''); setSavedNotice(false); }}
                      className="min-h-[40px] px-3 py-2 rounded-lg bg-error-container/60 hover:bg-error-container text-on-error-container border border-error/25 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <Trash2 size={14} aria-hidden="true" />
                      <span>Hapus</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          </fieldset>

          {/* Printer & Receipt Fieldset */}
          <fieldset className="bg-surface-container-lowest border border-outline-variant rounded-xl p-4 sm:p-5 flex flex-col gap-4">
            <legend className="px-2 text-xs font-semibold text-on-surface flex items-center gap-1.5">
              <Printer size={14} className="text-on-surface-variant" aria-hidden="true" />
              Printer &amp; struk belanja
            </legend>

            <div className="flex flex-col gap-2" role="radiogroup" aria-label="Pilih mode printer default toko">
              <span className="text-xs font-semibold text-on-surface">Mode Printer Default Outlet</span>
              {PRINT_MODE_OPTIONS.filter(opt => opt.value !== 'cups' || localCupsPrintEnabled).map(opt => (
                <label
                  key={opt.value}
                  htmlFor={`print-mode-${opt.value}`}
                  className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${
                    printMode === opt.value
                      ? 'bg-surface-container-high border-outline text-on-surface'
                      : 'bg-surface-dim border-outline-variant text-on-surface-variant hover:border-outline'
                  }`}
                >
                  <input
                    id={`print-mode-${opt.value}`}
                    type="radio"
                    name="print_mode"
                    value={opt.value}
                    checked={printMode === opt.value}
                    onChange={() => { setPrintMode(opt.value); setSavedNotice(false); }}
                    disabled={saving}
                    className="mt-0.5 w-4 h-4 accent-primary cursor-pointer shrink-0"
                  />
                  <span className="flex flex-col">
                    <span className="text-xs font-semibold text-on-surface flex flex-wrap items-center gap-2">
                      <span>{opt.label}</span>
                      {opt.value === 'bluetooth' && !bluetoothSupported && (
                        <span className="px-1.5 py-0.5 rounded bg-warning-container text-on-warning-container border border-warning/25 text-[0.625rem] font-medium">
                          Browser ini tidak mendukung Web Bluetooth
                        </span>
                      )}
                    </span>
                    <span className="text-[0.6875rem] text-on-surface-variant mt-0.5">{opt.desc}</span>
                  </span>
                </label>
              ))}
            </div>

            <div className="flex flex-col gap-2" role="radiogroup" aria-label="Pilih lebar kertas struk default toko">
              <span className="text-xs font-semibold text-on-surface">Lebar Kertas Struk Default Outlet</span>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {PAPER_WIDTH_OPTIONS.map(opt => (
                  <label
                    key={opt.value}
                    htmlFor={`paper-width-${opt.value}`}
                    className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${
                      receiptPaperWidth === opt.value
                        ? 'bg-surface-container-high border-outline text-on-surface'
                        : 'bg-surface-dim border-outline-variant text-on-surface-variant hover:border-outline'
                    }`}
                  >
                    <input
                      id={`paper-width-${opt.value}`}
                      type="radio"
                      name="receipt_paper_width"
                      value={opt.value}
                      checked={receiptPaperWidth === opt.value}
                      onChange={() => { setReceiptPaperWidth(opt.value); setSavedNotice(false); }}
                      disabled={saving}
                      className="mt-0.5 w-4 h-4 accent-primary cursor-pointer shrink-0"
                    />
                    <span className="flex flex-col">
                      <span className="text-xs font-semibold text-on-surface">{opt.label}</span>
                      <span className="text-[0.6875rem] text-on-surface-variant mt-0.5">{opt.desc}</span>
                    </span>
                  </label>
                ))}
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="settings-receipt-footer" className="text-xs font-semibold text-on-surface">
                Pesan Footer Struk
              </label>
              <input
                id="settings-receipt-footer"
                name="receipt_footer"
                type="text"
                maxLength={STORE_SETTINGS_LIMITS.receipt_footer}
                value={receiptFooter}
                onChange={e => { setReceiptFooter(e.target.value); setSavedNotice(false); }}
                placeholder="Terima kasih telah berbelanja!"
                className="min-h-[44px] bg-surface-dim border border-outline-variant rounded-lg px-3.5 py-2.5 text-sm text-on-surface focus:border-primary outline-none transition-colors"
                disabled={saving}
              />
            </div>

            <label
              htmlFor="settings-auto-print"
              className="flex items-center justify-between gap-4 p-3 rounded-lg bg-surface-dim border border-outline-variant cursor-pointer min-h-[44px]"
            >
              <span className="flex flex-col min-w-0">
                <span className="text-xs font-semibold text-on-surface">
                  Cetak struk otomatis setelah pembayaran berhasil
                </span>
                <span className="text-[0.6875rem] text-on-surface-variant mt-0.5">
                  Jika nonaktif, kasir akan melihat dialog konfirmasi cetak cepat setelah transaksi selesai.
                </span>
              </span>
              <input
                id="settings-auto-print"
                name="auto_print_receipt"
                type="checkbox"
                role="switch"
                aria-checked={autoPrintReceipt}
                checked={autoPrintReceipt}
                onChange={e => { setAutoPrintReceipt(e.target.checked); setSavedNotice(false); }}
                disabled={saving}
                className="fahinex-switch shrink-0"
              />
            </label>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={handleTestPrint}
                className="min-h-[40px] px-4 py-2 rounded-lg bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-xs font-semibold text-on-surface inline-flex items-center gap-2 cursor-pointer transition-colors"
              >
                <Printer size={14} className="text-on-surface-variant" aria-hidden="true" />
                <span>Uji Cetak Struk</span>
              </button>
              <span className="text-[0.6875rem] font-mono text-on-surface-variant">
                Aktif di perangkat ini: {PRINT_MODE_SHORT_LABEL[effectivePreviewSettings.print_mode]} · {effectivePreviewSettings.receipt_paper_width}mm
              </span>
            </div>
          </fieldset>

          {/* Login Session Duration & Security Fieldset */}
          <fieldset className="bg-surface-container-lowest border border-outline-variant rounded-xl p-4 sm:p-5 flex flex-col gap-4">
            <legend className="px-2 text-xs font-semibold text-on-surface flex items-center gap-1.5">
              <Clock size={14} className="text-on-surface-variant" aria-hidden="true" />
              Keamanan &amp; durasi sesi login
            </legend>

            <p className="text-[0.6875rem] text-on-surface-variant leading-relaxed">
              Sesuaikan masa aktif login akun karyawan di cabang ini dengan jam kerja operasional ({MIN_STORE_SESSION_HOURS}–{MAX_STORE_SESSION_HOURS} jam). Perubahan berlaku mulai login berikutnya.
            </p>

            <div className="flex flex-col gap-2">
              <span className="text-xs font-semibold text-on-surface">Preset Cepat Jam Kerja</span>
              <div className="flex flex-wrap gap-1.5">
                {SESSION_DURATION_PRESET_HOURS.map(hours => (
                  <button
                    key={hours}
                    type="button"
                    disabled={saving}
                    onClick={() => {
                      setSessionDurationHours(hours);
                      setSessionHoursText(String(hours));
                      setSessionHoursWarning('');
                      setFormError('');
                      setSavedNotice(false);
                    }}
                    className={`px-3 py-1.5 rounded-lg border text-xs font-mono font-semibold transition-colors cursor-pointer ${
                      sessionDurationHours === hours
                        ? 'bg-surface-container-highest border-outline text-on-surface'
                        : 'bg-surface-dim border-outline-variant text-on-surface-variant hover:text-on-surface'
                    }`}
                  >
                    {hours} jam
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-col gap-1.5 max-w-xs">
              <label htmlFor="settings-session-hours" className="text-xs font-semibold text-on-surface">
                Durasi Sesi Login Kustom (Jam)
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="settings-session-hours"
                  name="session_duration_hours"
                  type="text"
                  inputMode="numeric"
                  aria-invalid={sessionHoursWarning ? 'true' : undefined}
                  aria-describedby={sessionHoursWarning ? 'settings-session-hours-error' : undefined}
                  value={sessionHoursText}
                  onChange={e => {
                    const res = sanitizeNumericFieldInput(e.target.value, {
                      kind: 'quantity',
                      previousValue: sessionHoursText,
                    });
                    setSessionHoursText(res.digits);
                    setSessionHoursWarning(res.warning ?? '');
                    if (res.warning) {
                      setFormError(res.warning);
                      return;
                    }
                    setFormError('');
                    if (res.digits === '') {
                      setSessionDurationHours(0);
                    } else {
                      const parsed = parseInt(res.digits, 10);
                      setSessionDurationHours(Number.isFinite(parsed) ? parsed : 0);
                    }
                    setSavedNotice(false);
                  }}
                  disabled={saving}
                  className="w-28 min-h-[44px] bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-sm font-mono font-semibold text-on-surface focus:border-primary outline-none tabular-nums"
                />
                <span className="text-xs text-on-surface-variant">
                  jam (batas aman {MIN_STORE_SESSION_HOURS}–{MAX_STORE_SESSION_HOURS} jam)
                </span>
              </div>
              {sessionHoursWarning && (
                <p id="settings-session-hours-error" role="alert" className="flex items-start gap-1 text-[0.6875rem] text-error font-medium">
                  <AlertCircle size={12} className="shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{sessionHoursWarning}</span>
                </p>
              )}
            </div>

            <div className="pt-3 border-t border-outline-variant flex flex-col gap-3">
              <span className="text-xs font-semibold text-on-surface">
                Keamanan Kasir &amp; Jadwal Shift
              </span>

              <div className="flex flex-col gap-1.5 max-w-sm">
                <label htmlFor="settings-idle-lock-minutes" className="text-xs font-semibold text-on-surface">
                  Auto-Lock Layar Kasir (Saat Idle)
                </label>
                <select
                  id="settings-idle-lock-minutes"
                  value={String(idleLockMinutes)}
                  onChange={e => {
                    const val = Number(e.target.value) as IdleLockMinutes;
                    if (VALID_IDLE_LOCK_MINUTES.includes(val)) {
                      setIdleLockMinutes(val);
                      setSavedNotice(false);
                    }
                  }}
                  disabled={saving}
                  className="min-h-[44px] bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-xs text-on-surface focus:border-primary outline-none"
                >
                  <option value="0">Nonaktif</option>
                  <option value="15">Kunci otomatis setelah 15 menit idle</option>
                  <option value="20">Kunci otomatis setelah 20 menit idle</option>
                  <option value="30">Kunci otomatis setelah 30 menit idle</option>
                </select>
                <span className="text-[0.6875rem] text-on-surface-variant">
                  Keranjang &amp; shift tetap aman saat layar terkunci. Buka kembali dengan PIN/password kasir atau override owner.
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="settings-shift-closing-time" className="text-xs font-semibold text-on-surface">
                    Jam Tutup Shift Jadwal
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      id="settings-shift-closing-time"
                      type="time"
                      value={shiftClosingTime}
                      onChange={e => {
                        setShiftClosingTime(e.target.value);
                        setSavedNotice(false);
                      }}
                      disabled={saving}
                      className="flex-1 min-h-[44px] bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-xs font-mono text-on-surface focus:border-primary outline-none"
                    />
                    {shiftClosingTime && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => {
                          setShiftClosingTime('');
                          setSavedNotice(false);
                        }}
                        className="min-h-[44px] px-2.5 rounded-lg border border-outline-variant bg-surface-dim text-xs text-on-surface-variant hover:text-on-surface cursor-pointer"
                      >
                        Reset
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex flex-col gap-1.5">
                  <label htmlFor="settings-shift-early-threshold" className="text-xs font-semibold text-on-surface">
                    Toleransi Lebih Awal (mnt)
                  </label>
                  <input
                    id="settings-shift-early-threshold"
                    type="text"
                    inputMode="numeric"
                    aria-invalid={shiftEarlyWarning ? 'true' : undefined}
                    aria-describedby={shiftEarlyWarning ? 'settings-shift-early-threshold-error' : undefined}
                    value={shiftEarlyCloseThresholdMinutes}
                    onChange={e => {
                      const res = sanitizeNumericFieldInput(e.target.value, {
                        kind: 'quantity',
                        previousValue: shiftEarlyCloseThresholdMinutes,
                      });
                      setShiftEarlyCloseThresholdMinutes(res.digits);
                      if (res.warning) {
                        const msg = res.hadNegativeSign
                          ? 'Toleransi tutup shift tidak boleh negatif (minus).'
                          : 'Toleransi tutup shift hanya boleh berisi angka bulat.';
                        setShiftEarlyWarning(msg);
                        setFormError(msg);
                        return;
                      }
                      setShiftEarlyWarning('');
                      setFormError('');
                      setSavedNotice(false);
                    }}
                    disabled={saving}
                    placeholder="30"
                    className="min-h-[44px] bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-xs font-mono text-on-surface focus:border-primary outline-none tabular-nums"
                  />
                  {shiftEarlyWarning && (
                    <p id="settings-shift-early-threshold-error" role="alert" className="flex items-start gap-1 text-[0.6875rem] text-error font-medium">
                      <AlertCircle size={12} className="shrink-0 mt-0.5" aria-hidden="true" />
                      <span>{shiftEarlyWarning}</span>
                    </p>
                  )}
                </div>

                <div className="flex flex-col gap-1.5">
                  <label htmlFor="settings-shift-min-duration" className="text-xs font-semibold text-on-surface">
                    Durasi Minimal Shift (mnt)
                  </label>
                  <input
                    id="settings-shift-min-duration"
                    type="text"
                    inputMode="numeric"
                    aria-invalid={shiftMinDurationWarning ? 'true' : undefined}
                    aria-describedby={shiftMinDurationWarning ? 'settings-shift-min-duration-error' : undefined}
                    value={shiftMinDurationMinutes}
                    onChange={e => {
                      const res = sanitizeNumericFieldInput(e.target.value, {
                        kind: 'quantity',
                        previousValue: shiftMinDurationMinutes,
                      });
                      setShiftMinDurationMinutes(res.digits);
                      if (res.warning) {
                        const msg = res.hadNegativeSign
                          ? 'Durasi minimal shift tidak boleh negatif (minus).'
                          : 'Durasi minimal shift hanya boleh berisi angka bulat.';
                        setShiftMinDurationWarning(msg);
                        setFormError(msg);
                        return;
                      }
                      setShiftMinDurationWarning('');
                      setFormError('');
                      setSavedNotice(false);
                    }}
                    disabled={saving}
                    placeholder="0"
                    className="min-h-[44px] bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-xs font-mono text-on-surface focus:border-primary outline-none tabular-nums"
                  />
                  {shiftMinDurationWarning && (
                    <p id="settings-shift-min-duration-error" role="alert" className="flex items-start gap-1 text-[0.6875rem] text-error font-medium">
                      <AlertCircle size={12} className="shrink-0 mt-0.5" aria-hidden="true" />
                      <span>{shiftMinDurationWarning}</span>
                    </p>
                  )}
                </div>
              </div>
              <span className="text-[0.6875rem] text-on-surface-variant">
                Jika staf menutup shift melebihi toleransi sebelum jam tutup jadwal (atau kurang dari durasi minimal), Owner dan Admin Toko otomatis menerima peringatan di kotak notifikasi. Pastikan Jam Tutup Shift Jadwal atau Durasi Minimal Shift sudah diisi agar peringatan aktif.
              </span>
            </div>
          </fieldset>

          {/* Per-Device Local Hardware Preferences Fieldset */}
          <fieldset className="bg-surface-container-lowest border border-outline-variant rounded-xl p-4 sm:p-5 flex flex-col gap-4">
            <legend id="device-local-prefs-heading" className="px-2 text-xs font-semibold text-on-surface flex items-center gap-1.5">
              <Laptop size={14} className="text-on-surface-variant" aria-hidden="true" />
              Preferensi perangkat ini (Lokal)
            </legend>

            <p className="text-[0.6875rem] text-on-surface-variant leading-relaxed">
              Tersimpan otomatis hanya pada perangkat ini agar kasir PC desktop (80mm USB) dan tablet/HP (58mm Bluetooth/Browser) dapat berjalan bersamaan.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="device-print-mode-override" className="text-xs font-semibold text-on-surface">
                  Mode Printer Perangkat Ini
                </label>
                <select
                  id="device-print-mode-override"
                  name="device_print_mode_override"
                  value={devicePrefs.print_mode_override}
                  onChange={e => updateLocalDevicePref({ print_mode_override: e.target.value as PrintModeOverride })}
                  className="min-h-[44px] bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-xs text-on-surface focus:border-primary outline-none transition-colors"
                >
                  <option value="inherit">Ikuti default outlet ({PRINT_MODE_SHORT_LABEL[printMode]})</option>
                  <option value="browser">Browser Print / PDF</option>
                  <option value="bluetooth">
                    Bluetooth Thermal{bluetoothSupported ? '' : ' (tidak didukung browser ini)'}
                  </option>
                  {localCupsPrintEnabled && (
                    <option value="cups">Printer Thermal Lokal Server</option>
                  )}
                  {desktopRuntime && (
                    <option value="native_desktop">Printer Native Desktop — ESC/POS Silent</option>
                  )}
                </select>
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="device-paper-width-override" className="text-xs font-semibold text-on-surface">
                  Lebar Kertas Perangkat Ini
                </label>
                <select
                  id="device-paper-width-override"
                  name="device_paper_width_override"
                  value={String(devicePrefs.paper_width_override)}
                  onChange={e => {
                    const val = e.target.value === 'inherit' ? 'inherit' : (Number(e.target.value) as PaperWidthOverride);
                    updateLocalDevicePref({ paper_width_override: val });
                  }}
                  className="min-h-[44px] bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-xs text-on-surface focus:border-primary outline-none transition-colors"
                >
                  <option value="inherit">Ikuti default outlet ({receiptPaperWidth}mm)</option>
                  <option value="58">58mm (32 kolom)</option>
                  <option value="80">80mm (48 kolom)</option>
                </select>
              </div>
            </div>

            <label
              htmlFor="device-keep-screen-awake"
              className="flex items-center justify-between gap-4 p-3 rounded-lg bg-surface-dim border border-outline-variant cursor-pointer min-h-[44px]"
            >
              <span className="flex flex-col min-w-0">
                <span className="text-xs font-semibold text-on-surface">
                  Cegah layar tidur saat shift kasir aktif
                </span>
                <span className="text-[0.6875rem] text-on-surface-variant mt-0.5">
                  Menjaga layar tablet/HP tetap menyala di meja kasir (nonaktif otomatis saat baterai kritis/hemat daya).
                </span>
              </span>
              <input
                id="device-keep-screen-awake"
                name="device_keep_screen_awake"
                type="checkbox"
                role="switch"
                aria-checked={devicePrefs.keep_screen_awake}
                checked={devicePrefs.keep_screen_awake}
                onChange={e => updateLocalDevicePref({ keep_screen_awake: e.target.checked })}
                className="fahinex-switch shrink-0"
              />
            </label>

            {desktopRuntime && (
              <div
                id="desktop-native-controls"
                className="flex flex-col gap-3.5 pt-3 border-t border-outline-variant"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg bg-surface-dim border border-outline-variant">
                  <div className="flex flex-col gap-0.5 min-w-0">
                    <span className="text-xs font-semibold text-on-surface">
                      Fahinex POS Desktop
                      {desktopProfile?.app_version ? ` v${desktopProfile.app_version}` : ''}
                    </span>
                    <span className="text-[0.6875rem] font-mono text-on-surface-variant tabular-nums">
                      {desktopProfile
                        ? `${desktopProfile.os.toUpperCase()} (${desktopProfile.arch}) · ${(desktopProfile.total_ram_mb / MB_PER_GB).toFixed(1)} GB RAM · ${desktopProfile.cpu_cores} CPU · Mode Hemat: ${desktopProfile.low_spec_mode_active ? 'Aktif' : 'Nonaktif'}`
                        : 'Memuat spesifikasi perangkat...'}
                    </span>
                  </div>
                  <button
                    id="btn-open-desktop-launcher"
                    type="button"
                    onClick={() => void handleOpenDesktopLauncher()}
                    className="min-h-[36px] px-3 py-1.5 rounded-lg bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-xs font-semibold text-on-surface inline-flex items-center gap-1.5 cursor-pointer transition-colors shrink-0"
                  >
                    <SlidersHorizontal size={13} aria-hidden="true" />
                    <span>Pengaturan Perangkat</span>
                  </button>
                </div>

                {desktopConfig && (
                  <div className="flex flex-col gap-3 p-3 rounded-lg bg-surface-dim border border-outline-variant">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-on-surface">
                        Printer Native Desktop (ESC/POS Silent)
                      </span>
                      <button
                        id="btn-refresh-native-printers"
                        type="button"
                        disabled={loadingNativePrinters}
                        onClick={() => void refreshNativePrinters()}
                        className="min-h-[34px] px-2.5 py-1 rounded-lg bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-[0.6875rem] font-semibold text-on-surface inline-flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50"
                      >
                        <RefreshCw
                          size={12}
                          className={loadingNativePrinters ? 'animate-spin' : undefined}
                          aria-hidden="true"
                        />
                        <span>Muat Ulang Daftar</span>
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="flex flex-col gap-1.5">
                        <label htmlFor="desktop-printer-transport" className="text-xs font-semibold text-on-surface">
                          Transport Printer
                        </label>
                        <select
                          id="desktop-printer-transport"
                          value={desktopConfig.printer_transport}
                          onChange={e =>
                            setDesktopConfig(prev =>
                              prev
                                ? { ...prev, printer_transport: e.target.value as PrinterTransport }
                                : prev
                            )
                          }
                          className="min-h-[40px] bg-surface-container-lowest border border-outline-variant rounded-lg px-3 py-2 text-xs text-on-surface focus:border-primary outline-none transition-colors"
                        >
                          <option value="spooler">OS Spooler (USB / Driver Sistem)</option>
                          <option value="tcp">LAN TCP 9100 (Raw Socket)</option>
                          <option value="serial">Serial COM / USB-Serial</option>
                        </select>
                      </div>

                      {desktopConfig.printer_transport === 'spooler' && (
                        <div className="flex flex-col gap-1.5">
                          <label htmlFor="desktop-spooler-printer" className="text-xs font-semibold text-on-surface">
                            Printer Sistem (Spooler)
                          </label>
                          <select
                            id="desktop-spooler-printer"
                            value={desktopConfig.printer_name}
                            onChange={e =>
                              setDesktopConfig(prev =>
                                prev ? { ...prev, printer_name: e.target.value } : prev
                              )
                            }
                            className="min-h-[40px] bg-surface-container-lowest border border-outline-variant rounded-lg px-3 py-2 text-xs text-on-surface focus:border-primary outline-none transition-colors"
                          >
                            <option value="">-- Gunakan printer default OS --</option>
                            {nativePrinters.spooler_printers.map(printer => (
                              <option key={printer.system_name || printer.name} value={printer.name}>
                                {printer.name}
                                {printer.is_default ? ' (Default)' : ''}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}

                      {desktopConfig.printer_transport === 'tcp' && (
                        <>
                          <div className="flex flex-col gap-1.5">
                            <label htmlFor="desktop-tcp-host" className="text-xs font-semibold text-on-surface">
                              IP / Host Printer LAN
                            </label>
                            <input
                              id="desktop-tcp-host"
                              type="text"
                              value={desktopConfig.printer_tcp_host}
                              onChange={e =>
                                setDesktopConfig(prev =>
                                  prev ? { ...prev, printer_tcp_host: e.target.value } : prev
                                )
                              }
                              placeholder="192.168.1.100"
                              className="min-h-[40px] bg-surface-container-lowest border border-outline-variant rounded-lg px-3 py-2 text-xs font-mono text-on-surface focus:border-primary outline-none transition-colors"
                            />
                          </div>
                          <div className="flex flex-col gap-1.5">
                            <label htmlFor="desktop-tcp-port" className="text-xs font-semibold text-on-surface">
                              Port TCP
                            </label>
                            <input
                              id="desktop-tcp-port"
                              type="text"
                              inputMode="numeric"
                              aria-invalid={tcpPortWarning ? 'true' : undefined}
                              aria-describedby={tcpPortWarning ? 'desktop-tcp-port-error' : undefined}
                              value={tcpPortText}
                              onChange={e => {
                                const res = sanitizeNumericFieldInput(e.target.value, {
                                  kind: 'quantity',
                                  previousValue: tcpPortText,
                                });
                                setTcpPortText(res.digits);
                                setTcpPortWarning(res.warning ?? '');
                                if (res.warning) return;
                                const parsed = parseInt(res.digits, 10);
                                setDesktopConfig(prev =>
                                  prev
                                    ? {
                                        ...prev,
                                        printer_tcp_port: Number.isFinite(parsed) ? parsed : 0,
                                      }
                                    : prev
                                );
                              }}
                              className="min-h-[40px] bg-surface-container-lowest border border-outline-variant rounded-lg px-3 py-2 text-xs font-mono text-on-surface focus:border-primary outline-none transition-colors tabular-nums"
                            />
                            {tcpPortWarning && (
                              <p id="desktop-tcp-port-error" role="alert" className="flex items-start gap-1 text-[0.6875rem] text-error font-medium">
                                <AlertCircle size={12} className="shrink-0 mt-0.5" aria-hidden="true" />
                                <span>{tcpPortWarning}</span>
                              </p>
                            )}
                          </div>
                        </>
                      )}

                      {desktopConfig.printer_transport === 'serial' && (
                        <>
                          <div className="flex flex-col gap-1.5">
                            <label htmlFor="desktop-serial-port" className="text-xs font-semibold text-on-surface">
                              Port Serial (COM / tty)
                            </label>
                            <select
                              id="desktop-serial-port"
                              value={desktopConfig.printer_serial_port}
                              onChange={e =>
                                setDesktopConfig(prev =>
                                  prev ? { ...prev, printer_serial_port: e.target.value } : prev
                                )
                              }
                              className="min-h-[40px] bg-surface-container-lowest border border-outline-variant rounded-lg px-3 py-2 text-xs font-mono text-on-surface focus:border-primary outline-none transition-colors"
                            >
                              <option value="">-- Pilih port serial --</option>
                              {nativePrinters.serial_ports.map(port => (
                                <option key={port.port_name} value={port.port_name}>
                                  {port.port_name}
                                  {port.description ? ` — ${port.description}` : ''}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="flex flex-col gap-1.5">
                            <label htmlFor="desktop-serial-baud" className="text-xs font-semibold text-on-surface">
                              Baud Rate
                            </label>
                            <select
                              id="desktop-serial-baud"
                              value={String(desktopConfig.printer_baud_rate || DEFAULT_SERIAL_BAUD_RATE)}
                              onChange={e => {
                                const parsed = parseInt(e.target.value, 10);
                                setDesktopConfig(prev =>
                                  prev
                                    ? {
                                        ...prev,
                                        printer_baud_rate: Number.isFinite(parsed)
                                          ? parsed
                                          : DEFAULT_SERIAL_BAUD_RATE,
                                      }
                                    : prev
                                );
                              }}
                              className="min-h-[40px] bg-surface-container-lowest border border-outline-variant rounded-lg px-3 py-2 text-xs font-mono text-on-surface focus:border-primary outline-none transition-colors"
                            >
                              {SERIAL_BAUD_RATES.map(rate => (
                                <option key={rate} value={String(rate)}>
                                  {rate} bps
                                </option>
                              ))}
                            </select>
                          </div>
                        </>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        id="btn-save-desktop-printer"
                        type="button"
                        disabled={savingDesktopConfig}
                        onClick={() => void handleSaveDesktopPrinterConfig()}
                        className="min-h-[38px] px-3.5 py-2 rounded-lg bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50"
                      >
                        {savingDesktopConfig ? (
                          <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                        ) : (
                          <Save size={13} aria-hidden="true" />
                        )}
                        <span>Simpan Printer Desktop</span>
                      </button>

                      <button
                        id="btn-test-native-print"
                        type="button"
                        disabled={testingNativePrint}
                        onClick={() => void handleTestNativePrint()}
                        className="min-h-[38px] px-3.5 py-2 rounded-lg bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-xs font-semibold text-on-surface inline-flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50"
                      >
                        {testingNativePrint ? (
                          <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                        ) : (
                          <Printer size={13} aria-hidden="true" />
                        )}
                        <span>Uji Cetak Native</span>
                      </button>

                      <button
                        id="btn-open-native-drawer"
                        type="button"
                        disabled={testingCashDrawer}
                        onClick={() => void handleOpenNativeCashDrawer()}
                        className="min-h-[38px] px-3.5 py-2 rounded-lg bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-xs font-semibold text-on-surface inline-flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50"
                      >
                        {testingCashDrawer ? (
                          <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                        ) : (
                          <Banknote size={13} aria-hidden="true" />
                        )}
                        <span>Buka Laci Kasir</span>
                      </button>
                    </div>

                    {/* Kiosk & Fullscreen Desktop Controls */}
                    <div className="flex flex-col gap-2.5 pt-3 border-t border-outline-variant">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-col">
                          <span className="text-xs font-semibold text-on-surface">
                            Mode Kiosk &amp; Layar Penuh
                          </span>
                          <span className="text-[0.6875rem] text-on-surface-variant">
                            Kunci jendela kasir ke layar penuh. Tekan Ctrl+Shift+K (atau Cmd+Shift+K di macOS) untuk keluar kapan saja.
                          </span>
                        </div>
                        <button
                          id="btn-toggle-kiosk-live"
                          type="button"
                          disabled={togglingKiosk}
                          onClick={() => {
                            const nextEnabled = !(kioskState?.kiosk_mode ?? Boolean(desktopConfig.kiosk_mode));
                            if (nextEnabled) {
                              setConfirmKioskEnable(true);
                              return;
                            }
                            void handleToggleKioskLive();
                          }}
                          className="min-h-[36px] px-3 py-1.5 rounded-lg bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-xs font-semibold text-on-surface inline-flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50"
                        >
                          {togglingKiosk ? (
                            <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                          ) : (
                            <Maximize2 size={13} aria-hidden="true" />
                          )}
                          <span>
                            {kioskState?.kiosk_mode ? 'Keluar Mode Kiosk' : 'Aktifkan Mode Kiosk'}
                          </span>
                        </button>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <label
                          htmlFor="desktop-kiosk-mode"
                          className="flex items-center justify-between gap-3 p-2.5 rounded-lg bg-surface-container-lowest border border-outline-variant cursor-pointer"
                        >
                          <span className="text-xs font-medium text-on-surface">Mulai dalam mode Kiosk</span>
                          <input
                            id="desktop-kiosk-mode"
                            type="checkbox"
                            role="switch"
                            checked={Boolean(desktopConfig.kiosk_mode)}
                            onChange={e =>
                              setDesktopConfig(prev =>
                                prev ? { ...prev, kiosk_mode: e.target.checked } : prev
                              )
                            }
                            className="fahinex-switch shrink-0"
                          />
                        </label>
                        <label
                          htmlFor="desktop-kiosk-always-on-top"
                          className="flex items-center justify-between gap-3 p-2.5 rounded-lg bg-surface-container-lowest border border-outline-variant cursor-pointer"
                        >
                          <span className="text-xs font-medium text-on-surface">Selalu di atas (Always on Top)</span>
                          <input
                            id="desktop-kiosk-always-on-top"
                            type="checkbox"
                            role="switch"
                            checked={Boolean(desktopConfig.kiosk_always_on_top)}
                            onChange={e =>
                              setDesktopConfig(prev =>
                                prev ? { ...prev, kiosk_always_on_top: e.target.checked } : prev
                              )
                            }
                            className="fahinex-switch shrink-0"
                          />
                        </label>
                        <label
                          htmlFor="desktop-kiosk-hide-decorations"
                          className="flex items-center justify-between gap-3 p-2.5 rounded-lg bg-surface-container-lowest border border-outline-variant cursor-pointer"
                        >
                          <span className="text-xs font-medium text-on-surface">Sembunyikan bingkai jendela</span>
                          <input
                            id="desktop-kiosk-hide-decorations"
                            type="checkbox"
                            role="switch"
                            checked={Boolean(desktopConfig.kiosk_hide_decorations)}
                            onChange={e =>
                              setDesktopConfig(prev =>
                                prev ? { ...prev, kiosk_hide_decorations: e.target.checked } : prev
                              )
                            }
                            className="fahinex-switch shrink-0"
                          />
                        </label>
                        <label
                          htmlFor="desktop-kiosk-shortcut-guard"
                          className="flex items-center justify-between gap-3 p-2.5 rounded-lg bg-surface-container-lowest border border-outline-variant cursor-pointer"
                        >
                          <span className="text-xs font-medium text-on-surface">Blokir muat ulang halaman (Mode Kiosk)</span>
                          <input
                            id="desktop-kiosk-shortcut-guard"
                            type="checkbox"
                            role="switch"
                            checked={desktopConfig.kiosk_shortcut_guard !== false}
                            onChange={e =>
                              setDesktopConfig(prev =>
                                prev ? { ...prev, kiosk_shortcut_guard: e.target.checked } : prev
                              )
                            }
                            className="fahinex-switch shrink-0"
                          />
                        </label>
                      </div>
                    </div>

                    {/* App Updater Controls */}
                    <div className="flex flex-col gap-2.5 pt-3 border-t border-outline-variant">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-on-surface">
                          Pembaruan Aplikasi
                        </span>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            id="btn-check-app-update"
                            type="button"
                            disabled={checkingUpdate}
                            onClick={() => void handleCheckAppUpdate()}
                            className="min-h-[36px] px-3 py-1.5 rounded-lg bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-xs font-semibold text-on-surface inline-flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50"
                          >
                            {checkingUpdate ? (
                              <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                            ) : (
                              <ArrowUpCircle size={13} aria-hidden="true" />
                            )}
                            <span>Cek Pembaruan</span>
                          </button>
                          {updateResult?.update_available && (
                            <button
                              id="btn-install-app-update"
                              type="button"
                              disabled={installingUpdate}
                              onClick={() => setConfirmInstallUpdate(true)}
                              className="min-h-[36px] px-3 py-1.5 rounded-lg bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50"
                            >
                              {installingUpdate ? (
                                <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                              ) : (
                                <Download size={13} aria-hidden="true" />
                              )}
                              <span>Pasang v{updateResult.latest_version}</span>
                            </button>
                          )}
                        </div>
                      </div>

                      <label
                        htmlFor="desktop-auto-update-enabled"
                        className="flex items-center justify-between gap-3 p-2.5 rounded-lg bg-surface-container-lowest border border-outline-variant cursor-pointer"
                      >
                        <span className="text-xs font-medium text-on-surface">Aktifkan pemeriksaan update otomatis</span>
                        <input
                          id="desktop-auto-update-enabled"
                          type="checkbox"
                          role="switch"
                          checked={desktopConfig.auto_update_enabled !== false}
                          onChange={e =>
                            setDesktopConfig(prev =>
                              prev ? { ...prev, auto_update_enabled: e.target.checked } : prev
                            )
                          }
                          className="fahinex-switch shrink-0"
                        />
                      </label>

                      {updateResult && (
                        <p className="text-[0.6875rem] font-mono text-on-surface-variant">
                          Status: {updateResult.message}
                        </p>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </fieldset>

          {/* Multi-Outlet Branch Management Fieldset */}
          <fieldset className="bg-surface-container-lowest border border-outline-variant rounded-xl p-4 sm:p-5 flex flex-col gap-4">
            <legend className="px-2 text-xs font-semibold text-on-surface flex items-center gap-1.5">
              <Building2 size={14} className="text-on-surface-variant" aria-hidden="true" />
              Cabang / outlet usaha
            </legend>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[0.6875rem] text-on-surface-variant leading-relaxed">
                Setiap cabang memiliki katalog, stok, shift kasir, dan pengaturan struk yang terisolasi otomatis.
              </p>
              {(() => {
                const outletQuotaReached = Boolean(
                  subscriptionInfo &&
                    usageInfo &&
                    usageInfo.outlets >= subscriptionInfo.limits.max_outlets
                );
                return (
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {outletQuotaReached && (
                      <button
                        id="btn-upgrade-plan-outlet"
                        type="button"
                        onClick={() => setUpgradeSupportOpen(true)}
                        className="min-h-[40px] px-3.5 py-2 rounded-lg bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <ArrowUpCircle size={14} aria-hidden="true" />
                        <span>Upgrade Paket</span>
                      </button>
                    )}
                    <button
                      id="btn-open-add-outlet"
                      type="button"
                      disabled={outletQuotaReached}
                      title={
                        outletQuotaReached
                          ? `Batas cabang paket ${subscriptionInfo?.plan_label ?? ''} (${subscriptionInfo?.limits.max_outlets}) telah tercapai.`
                          : undefined
                      }
                      onClick={() => setAddOutletOpen(true)}
                      className="min-h-[40px] px-3.5 py-2 rounded-lg bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-xs font-semibold text-on-surface inline-flex items-center gap-1.5 cursor-pointer transition-colors shrink-0 disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <Plus size={14} aria-hidden="true" />
                      <span>Tambah Cabang</span>
                    </button>
                  </div>
                );
              })()}
            </div>

            {loadingOutlets && outlets.length === 0 ? (
              <div className="py-4 text-xs text-on-surface-variant flex items-center gap-2">
                <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                <span>Memuat daftar cabang...</span>
              </div>
            ) : outletsLoadError && outlets.length === 0 ? (
              <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-error/25 bg-error-container/50 text-on-error-container px-3 py-2.5 text-xs">
                <span className="font-medium">{outletsLoadError}</span>
                <button
                  type="button"
                  onClick={() => void fetchOutlets()}
                  className="px-2.5 py-1 rounded-md bg-surface-container-lowest/90 hover:bg-surface-container-lowest border border-outline-variant text-on-surface font-semibold cursor-pointer"
                >
                  Muat Ulang
                </button>
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                {outlets.map(branch => {
                  const isCurrent = branch.id === outletId;
                  return (
                    <div
                      key={branch.id}
                      className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-lg bg-surface-dim border border-outline-variant"
                    >
                      <div className="flex flex-col flex-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                          <span className="text-xs font-semibold text-on-surface min-w-0 max-w-full truncate" title={branch.name}>
                            {branch.name}
                          </span>
                          {branch.is_default && (
                            <span className="px-1.5 py-0.5 rounded bg-surface-container-high border border-outline-variant text-[0.625rem] font-medium text-on-surface-variant">
                              Utama
                            </span>
                          )}
                          {isCurrent && (
                            <span className="px-1.5 py-0.5 rounded bg-primary-container text-on-primary-container border border-signal-teal/30 text-[0.625rem] font-semibold">
                              Aktif sekarang
                            </span>
                          )}
                          {!branch.is_active && (
                            <span className="px-1.5 py-0.5 rounded bg-error-container text-on-error-container border border-error/25 text-[0.625rem] font-medium">
                              Nonaktif
                            </span>
                          )}
                        </div>
                        {(branch.address || branch.phone) && (
                          <span
                            className="text-[0.6875rem] text-on-surface-variant mt-0.5 truncate"
                            title={[branch.address, branch.phone].filter(Boolean).join(' · ')}
                          >
                            {[branch.address, branch.phone].filter(Boolean).join(' · ')}
                          </span>
                        )}
                        {(branch.product_count !== undefined ||
                          branch.sales_count !== undefined ||
                          branch.staff_count !== undefined) && (
                          <span className="text-[0.625rem] font-mono text-on-surface-variant mt-0.5 tabular-nums">
                            {branch.product_count ?? 0} produk · {branch.sales_count ?? 0} transaksi · {branch.staff_count ?? 0} staf
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {!isCurrent && branch.is_active && onSwitchOutlet && (
                          <button
                            type="button"
                            onClick={() => setPendingSwitchOutlet(branch)}
                            className="min-h-[36px] px-3 py-1.5 rounded-lg bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-xs font-semibold text-on-surface cursor-pointer transition-colors"
                          >
                            Pindah
                          </button>
                        )}
                        {!branch.is_default && branch.is_active && (
                          <button
                            type="button"
                            disabled={settingDefaultOutletId === branch.id}
                            onClick={() => setPendingDefaultOutlet(branch)}
                            className="min-h-[36px] px-3 py-1.5 rounded-lg bg-transparent hover:bg-primary-container/50 border border-outline-variant text-xs font-medium text-on-surface-variant hover:text-on-surface cursor-pointer transition-colors disabled:opacity-50"
                          >
                            {settingDefaultOutletId === branch.id ? 'Menyimpan…' : 'Jadikan Utama'}
                          </button>
                        )}
                        {!branch.is_default && !isCurrent && (
                          <>
                            <button
                              type="button"
                              disabled={togglingOutletId === branch.id}
                              onClick={() => setPendingToggleOutlet(branch)}
                              className="min-h-[36px] px-3 py-1.5 rounded-lg bg-transparent hover:bg-surface-container-high border border-outline-variant text-xs font-medium text-on-surface-variant hover:text-on-surface cursor-pointer transition-colors disabled:opacity-50"
                            >
                              {branch.is_active ? 'Nonaktifkan' : 'Aktifkan'}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setDeleteOutletTarget(branch);
                                setDeleteOutletConfirmName('');
                              }}
                              className="min-h-[36px] px-3 py-1.5 rounded-lg bg-error-container/60 hover:bg-error-container border border-error/25 text-xs font-medium text-on-error-container inline-flex items-center gap-1 cursor-pointer transition-colors"
                            >
                              <Trash2 size={12} aria-hidden="true" />
                              <span>Hapus</span>
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </fieldset>

          {/* Tenant Data & Privacy Rights Fieldset */}
          <fieldset className="bg-surface-container-lowest border border-outline-variant rounded-xl p-4 sm:p-5 flex flex-col gap-4">
            <legend className="px-2 text-xs font-semibold text-on-surface flex items-center gap-1.5">
              <ShieldAlert size={14} className="text-on-surface-variant" aria-hidden="true" />
              Data &amp; privasi akun
            </legend>

            <p className="text-[0.6875rem] text-on-surface-variant leading-relaxed">
              Anda memegang kendali penuh atas data usaha Anda. Unduh salinan lengkap data toko kapan saja dalam format JSON atau nonaktifkan akun usaha secara mandiri.
            </p>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                id="btn-export-tenant-json"
                type="button"
                disabled={exportingData}
                onClick={() => void handleExportTenantData()}
                className="min-h-[40px] px-4 py-2 rounded-lg bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-xs font-semibold text-on-surface inline-flex items-center gap-2 cursor-pointer transition-colors disabled:opacity-50"
              >
                {exportingData ? (
                  <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                ) : (
                  <Download size={14} className="text-on-surface-variant" aria-hidden="true" />
                )}
                <span>Unduh Data Toko (JSON)</span>
              </button>

              <button
                id="btn-open-close-account"
                type="button"
                onClick={() => {
                  setClosePassword('');
                  setCloseConfirmText('');
                  setCloseAccountError('');
                  setCloseAccountOpen(true);
                }}
                className="min-h-[40px] px-3.5 py-2 rounded-lg bg-error-container/70 hover:bg-error-container text-on-error-container border border-error/25 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <Trash2 size={14} aria-hidden="true" />
                <span>Nonaktifkan Akun Usaha</span>
              </button>
            </div>
          </fieldset>

          <div
            className={`flex items-center justify-between gap-3 pt-2 ${
              isServerSettingsDirty
                ? 'sticky bottom-0 z-20 -mx-2 px-3 py-3 rounded-xl bg-surface-container border border-outline-variant shadow-lg'
                : 'justify-end'
            }`}
          >
            {isServerSettingsDirty && (
              <span className="text-xs font-medium text-on-surface-variant">
                Ada perubahan pengaturan yang belum disimpan.
              </span>
            )}
            <button
              type="submit"
              disabled={saving}
              className="min-h-[44px] px-6 py-2.5 rounded-lg bg-primary hover:bg-primary-hover text-on-primary font-semibold text-sm transition-colors cursor-pointer flex items-center gap-2 disabled:opacity-50 ml-auto"
            >
              {saving ? (
                <>
                  <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                  <span>Menyimpan...</span>
                </>
              ) : (
                <>
                  <Save size={16} aria-hidden="true" />
                  <span>Simpan Pengaturan</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>

      {/* Add Branch Modal (rendered outside main form to prevent nested forms) */}
      <ModalDialog
        id="add-outlet-dialog"
        open={addOutletOpen}
        onClose={() => { if (!creatingOutlet) setAddOutletOpen(false); }}
        title="Tambah Cabang Baru"
        subtitle="Cabang baru akan memiliki stok, shift, dan pengaturan struk terpisah."
        icon={<Building2 size={18} aria-hidden="true" />}
        dismissible={!creatingOutlet}
        maxWidth="28rem"
        footer={
          <>
            <button
              type="button"
              disabled={creatingOutlet}
              onClick={() => setAddOutletOpen(false)}
              className="bg-surface-container-highest border border-outline-variant text-on-surface text-xs font-semibold rounded-lg px-4 py-2.5 hover:bg-surface-container-high transition-colors cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              form="add-outlet-form"
              disabled={creatingOutlet}
              className="bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold rounded-lg px-5 py-2.5 inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
            >
              {creatingOutlet ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Plus size={14} aria-hidden="true" />}
              <span>Simpan Cabang</span>
            </button>
          </>
        }
      >
        <form id="add-outlet-form" onSubmit={handleCreateOutlet} className="flex flex-col gap-3.5">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="new-outlet-name" className="text-xs font-semibold text-on-surface">
              Nama Cabang <span aria-hidden="true" className="text-error">*</span>
            </label>
            <input
              id="new-outlet-name"
              name="new_outlet_name"
              type="text"
              required
              minLength={2}
              maxLength={120}
              value={newOutletName}
              onChange={e => setNewOutletName(e.target.value)}
              placeholder="Contoh: Cabang Sudirman"
              disabled={creatingOutlet}
              className="min-h-[44px] bg-surface-dim border border-outline-variant rounded-lg px-3.5 py-2 text-sm text-on-surface focus:border-primary outline-none transition-colors"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="new-outlet-address" className="text-xs font-semibold text-on-surface">
              Alamat Cabang (Opsional)
            </label>
            <input
              id="new-outlet-address"
              type="text"
              maxLength={300}
              value={newOutletAddress}
              onChange={e => setNewOutletAddress(e.target.value)}
              placeholder="Jl. Jenderal Sudirman No. 45"
              disabled={creatingOutlet}
              className="min-h-[44px] bg-surface-dim border border-outline-variant rounded-lg px-3.5 py-2 text-sm text-on-surface focus:border-primary outline-none transition-colors"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="new-outlet-phone" className="text-xs font-semibold text-on-surface">
              Telepon Cabang (Opsional)
            </label>
            <input
              id="new-outlet-phone"
              type="tel"
              inputMode="tel"
              maxLength={40}
              value={newOutletPhone}
              onChange={e => setNewOutletPhone(e.target.value)}
              placeholder="0812xxxxxxxx"
              disabled={creatingOutlet}
              className="min-h-[44px] bg-surface-dim border border-outline-variant rounded-lg px-3.5 py-2 text-sm font-mono text-on-surface focus:border-primary outline-none transition-colors"
            />
          </div>
        </form>
      </ModalDialog>

      {/* Self-Service Close Account Modal */}
      <ModalDialog
        id="close-account-dialog"
        open={closeAccountOpen}
        onClose={() => { if (!closingAccount) setCloseAccountOpen(false); }}
        title="Nonaktifkan Akun Usaha"
        subtitle="Seluruh sesi kasir akan segera dihentikan dan akun tidak dapat masuk kembali."
        icon={<ShieldAlert size={18} className="text-error" aria-hidden="true" />}
        dismissible={!closingAccount}
        maxWidth="28rem"
        footer={
          <>
            <button
              type="button"
              disabled={closingAccount}
              onClick={() => setCloseAccountOpen(false)}
              className="bg-surface-container-highest border border-outline-variant text-on-surface text-xs font-semibold rounded-lg px-4 py-2.5 hover:bg-surface-container-high transition-colors cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              form="close-account-form"
              disabled={closingAccount}
              className="bg-error hover:opacity-90 text-on-error text-xs font-semibold rounded-lg px-5 py-2.5 inline-flex items-center gap-1.5 transition-opacity cursor-pointer disabled:opacity-50"
            >
              {closingAccount ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Trash2 size={14} aria-hidden="true" />}
              <span>Nonaktifkan Sekarang</span>
            </button>
          </>
        }
      >
        <form id="close-account-form" onSubmit={handleCloseAccount} className="flex flex-col gap-3.5">
          <p className="text-xs text-on-surface-variant leading-relaxed">
            Data usaha akan tetap dicadangkan (backup) selama minimal <strong>60 hari kalender</strong> sebelum dapat dihapus permanen. Disarankan untuk mengunduh snapshot data toko (JSON) terlebih dahulu sebelum melanjutkan.
          </p>

          {closeAccountError && (
            <div role="alert" className="flex items-center gap-2 rounded-lg bg-error-container text-on-error-container border border-error/25 px-3 py-2 text-xs">
              <AlertCircle size={14} className="shrink-0" aria-hidden="true" />
              <span>{closeAccountError}</span>
            </div>
          )}

          <div className="flex flex-col gap-1.5">
            <label htmlFor="close-account-password" className="text-xs font-semibold text-on-surface">
              Password Pemilik
            </label>
            <input
              id="close-account-password"
              type="password"
              autoComplete="current-password"
              required
              value={closePassword}
              onChange={e => setClosePassword(e.target.value)}
              placeholder="Masukkan password Anda"
              disabled={closingAccount}
              className="min-h-[44px] bg-surface-dim border border-outline-variant rounded-lg px-3.5 py-2 text-sm text-on-surface focus:border-primary outline-none transition-colors"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="close-account-confirm" className="text-xs font-semibold text-on-surface">
              Ketik <span className="font-mono text-error">TUTUP</span> untuk konfirmasi
            </label>
            <input
              id="close-account-confirm"
              type="text"
              required
              value={closeConfirmText}
              onChange={e => setCloseConfirmText(e.target.value)}
              placeholder="TUTUP"
              disabled={closingAccount}
              className="min-h-[44px] bg-surface-dim border border-outline-variant rounded-lg px-3.5 py-2 text-sm font-mono text-on-surface focus:border-primary outline-none transition-colors"
            />
          </div>
        </form>
      </ModalDialog>

      <ModalDialog
        id="delete-outlet-dialog"
        open={Boolean(deleteOutletTarget)}
        onClose={() => { if (!deletingOutlet) setDeleteOutletTarget(null); }}
        title="Hapus Cabang Permanen"
        subtitle="Seluruh data produk, transaksi, shift, dan stok cabang ini akan dihapus."
        icon={<Trash2 size={18} className="text-error" aria-hidden="true" />}
        dismissible={!deletingOutlet}
        maxWidth="28rem"
        footer={
          <>
            <button
              type="button"
              disabled={deletingOutlet}
              onClick={() => setDeleteOutletTarget(null)}
              className="bg-surface-container-highest border border-outline-variant text-on-surface text-xs font-semibold rounded-lg px-4 py-2.5 hover:bg-surface-container-high transition-colors cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              form="delete-outlet-form"
              disabled={
                deletingOutlet ||
                !deleteOutletTarget ||
                deleteOutletConfirmName.trim().toLowerCase() !== deleteOutletTarget.name.trim().toLowerCase()
              }
              className="bg-error hover:opacity-90 text-on-error text-xs font-semibold rounded-lg px-5 py-2.5 inline-flex items-center gap-1.5 transition-opacity cursor-pointer disabled:opacity-40"
            >
              {deletingOutlet ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Trash2 size={14} aria-hidden="true" />}
              <span>Hapus Permanen</span>
            </button>
          </>
        }
      >
        {deleteOutletTarget && (
          <form id="delete-outlet-form" onSubmit={handleDeleteOutlet} className="flex flex-col gap-3.5">
            <div className="rounded-lg border border-error/25 bg-error-container/50 p-3 text-xs text-on-error-container space-y-1">
              <p className="font-semibold">Tindakan ini tidak dapat dibatalkan.</p>
              <p>
                Cabang <strong>{deleteOutletTarget.name}</strong> memiliki{' '}
                {deleteOutletTarget.product_count ?? 0} produk, {deleteOutletTarget.sales_count ?? 0} transaksi, dan{' '}
                {deleteOutletTarget.staff_count ?? 0} staf.
              </p>
              {(deleteOutletTarget.staff_count ?? 0) > 0 && (
                <p className="font-medium">
                  Catatan: Pindahkan atau hapus karyawan yang masih tertugaskan di cabang ini terlebih dahulu.
                </p>
              )}
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="delete-outlet-confirm-name" className="text-xs font-semibold text-on-surface">
                Ketik nama cabang <span className="font-mono text-error">{deleteOutletTarget.name}</span> untuk konfirmasi
              </label>
              <input
                id="delete-outlet-confirm-name"
                type="text"
                autoComplete="off"
                required
                value={deleteOutletConfirmName}
                onChange={e => setDeleteOutletConfirmName(e.target.value)}
                placeholder={deleteOutletTarget.name}
                disabled={deletingOutlet}
                className="min-h-[44px] bg-surface-dim border border-outline-variant rounded-lg px-3.5 py-2 text-sm text-on-surface focus:border-primary outline-none transition-colors"
              />
            </div>
          </form>
        )}
      </ModalDialog>

      <ConfirmDialog
        id="settings-toggle-outlet-confirm-dialog"
        open={Boolean(pendingToggleOutlet)}
        title={pendingToggleOutlet?.is_active ? 'Nonaktifkan Cabang?' : 'Aktifkan Kembali Cabang?'}
        description={
          pendingToggleOutlet
            ? pendingToggleOutlet.is_active
              ? `Cabang "${pendingToggleOutlet.name}" akan dinonaktifkan sehingga staf cabang tidak dapat beroperasi atau login hingga diaktifkan kembali.`
              : `Cabang "${pendingToggleOutlet.name}" akan diaktifkan kembali untuk operasional kasir.`
            : ''
        }
        confirmLabel={pendingToggleOutlet?.is_active ? 'Ya, Nonaktifkan' : 'Ya, Aktifkan'}
        tone={pendingToggleOutlet?.is_active ? 'danger' : 'primary'}
        busy={Boolean(pendingToggleOutlet && togglingOutletId === pendingToggleOutlet.id)}
        onConfirm={() => {
          if (!pendingToggleOutlet) return;
          const target = pendingToggleOutlet;
          setPendingToggleOutlet(null);
          void handleToggleOutletActive(target);
        }}
        onCancel={() => setPendingToggleOutlet(null)}
      />

      <ConfirmDialog
        id="settings-default-outlet-confirm-dialog"
        open={Boolean(pendingDefaultOutlet)}
        title="Jadikan Cabang Utama?"
        description={
          pendingDefaultOutlet
            ? `Tetapkan "${pendingDefaultOutlet.name}" sebagai cabang utama default saat akun pemilik atau sistem login?`
            : ''
        }
        confirmLabel="Ya, Jadikan Utama"
        busy={Boolean(pendingDefaultOutlet && settingDefaultOutletId === pendingDefaultOutlet.id)}
        onConfirm={() => {
          if (!pendingDefaultOutlet) return;
          const target = pendingDefaultOutlet;
          setPendingDefaultOutlet(null);
          void handleSetDefaultOutlet(target);
        }}
        onCancel={() => setPendingDefaultOutlet(null)}
      />

      <ConfirmDialog
        id="settings-switch-outlet-confirm-dialog"
        open={Boolean(pendingSwitchOutlet)}
        title="Pindah Cabang Aktif?"
        description={
          pendingSwitchOutlet
            ? `Pindah ke cabang "${pendingSwitchOutlet.name}"? Keranjang, pilihan diskon/member, dan draft form yang belum tersimpan akan di-reset.`
            : ''
        }
        confirmLabel="Ya, Pindah Cabang"
        onConfirm={() => {
          if (!pendingSwitchOutlet) return;
          const targetId = pendingSwitchOutlet.id;
          setPendingSwitchOutlet(null);
          onSwitchOutlet?.(targetId);
        }}
        onCancel={() => setPendingSwitchOutlet(null)}
      />

      <ConfirmDialog
        id="settings-kiosk-enable-confirm-dialog"
        open={confirmKioskEnable}
        title="Aktifkan Mode Kiosk Layar Penuh?"
        description="Jendela kasir akan dikunci ke layar penuh. Tekan Ctrl+Shift+K (atau Cmd+Shift+K di macOS) untuk keluar kapan saja."
        confirmLabel="Ya, Aktifkan Kiosk"
        busy={togglingKiosk}
        onConfirm={() => {
          setConfirmKioskEnable(false);
          void handleToggleKioskLive();
        }}
        onCancel={() => setConfirmKioskEnable(false)}
      />

      <ConfirmDialog
        id="settings-install-update-confirm-dialog"
        open={confirmInstallUpdate}
        title="Pasang Pembaruan Aplikasi?"
        description={
          updateResult?.latest_version
            ? `Pasang Fahinex POS Desktop v${updateResult.latest_version} sekarang? Aplikasi mungkin perlu dimulai ulang setelah instalasi selesai.`
            : 'Pasang pembaruan aplikasi desktop sekarang?'
        }
        confirmLabel="Ya, Pasang Sekarang"
        busy={installingUpdate}
        onConfirm={() => {
          setConfirmInstallUpdate(false);
          void handleInstallAppUpdate();
        }}
        onCancel={() => setConfirmInstallUpdate(false)}
      />

      <ConfirmDialog
        id="settings-critical-save-confirm-dialog"
        open={Boolean(pendingCriticalSave)}
        title="Konfirmasi Perubahan Pengaturan Penting"
        description="Perubahan berikut akan langsung berlaku di seluruh perangkat kasir cabang ini. Lanjutkan menyimpan?"
        details={
          pendingCriticalSave && (
            <ul className="list-disc pl-4 space-y-1 rounded-lg border border-outline-variant bg-surface-container-low p-3 text-xs text-on-surface">
              {pendingCriticalSave.map(item => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          )
        }
        confirmLabel="Ya, Simpan Pengaturan"
        busy={saving}
        onConfirm={() => void executeSaveSettings()}
        onCancel={() => setPendingCriticalSave(null)}
      />

      <SupportContactModal
        key={upgradeSupportOpen ? 'upgrade-billing-open' : 'upgrade-billing-closed'}
        open={upgradeSupportOpen}
        onClose={() => setUpgradeSupportOpen(false)}
        storeName={settings.store_name}
        subscription={subscriptionInfo}
        initialCategory="billing"
      />
    </section>
  );
}
