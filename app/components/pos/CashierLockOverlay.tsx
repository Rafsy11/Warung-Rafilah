'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, Lock, LogOut, ShieldCheck, UserCog } from 'lucide-react';
import { extractHttpResponseError } from '@/lib/api/client';

interface CashierLockOverlayProps {
  open: boolean;
  userName: string;
  userRoleLabel: string;
  isOffline: boolean;
  canForceLogout?: boolean;
  onUnlock: (unlockedBy: 'self' | 'owner_override' | 'admin_override') => void;
  onForceLogout: () => void;
}

const MIN_PIN_LENGTH = 4;
const MAX_PIN_LENGTH = 64;

/**
 * Full-screen native `<dialog>` PIN/password lock overlay shown when a cashier screen
 * is manually locked or hits the store's configured idle auto-lock timeout (`15–30` min).
 * Preserves active cart and shift state behind the modal.
 *
 * @example
 * <CashierLockOverlay open={isLocked} userName="Budi" userRoleLabel="Kasir" isOffline={false} onUnlock={...} onForceLogout={...} />
 */
export default function CashierLockOverlay({
  open,
  userName,
  userRoleLabel,
  isOffline,
  canForceLogout = true,
  onUnlock,
  onForceLogout,
}: CashierLockOverlayProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const [pin, setPin] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [overrideMode, setOverrideMode] = useState(false);
  const [overrideUsername, setOverrideUsername] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmLogout, setConfirmLogout] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) {
        dialog.showModal();
      }
      const timer = window.setTimeout(() => {
        setPin('');
        setShowPassword(false);
        setError(null);
        setConfirmLogout(false);
        inputRef.current?.focus();
      }, 0);
      return () => window.clearTimeout(timer);
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  const handleSubmit = useCallback(
    async (e?: React.FormEvent) => {
      e?.preventDefault();
      if (busy) return;
      if (isOffline) {
        setError('Koneksi offline — verifikasi PIN memerlukan server. Tunggu koneksi pulih.');
        return;
      }
      if (overrideMode && !overrideUsername.trim()) {
        setError('Masukkan username owner atau admin cabang.');
        return;
      }
      if (pin.length < MIN_PIN_LENGTH) {
        setError('Masukkan minimal 4 karakter PIN atau 6+ karakter password kombinasi huruf & angka.');
        return;
      }

      setBusy(true);
      setError(null);
      try {
        const res = await fetch('/api/auth/verify-pin', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            pin,
            ...(overrideMode ? { override_username: overrideUsername.trim() } : {}),
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          unlocked_by?: 'self' | 'owner_override' | 'admin_override';
          error?: { message?: string };
        };
        if (!res.ok || !data.ok) {
          setPin('');
          setError(
            extractHttpResponseError(res, data, 'PIN atau password salah.').message
          );
          return;
        }
        setPin('');
        setShowPassword(false);
        setOverrideMode(false);
        setOverrideUsername('');
        onUnlock(data.unlocked_by ?? 'self');
      } catch {
        setError('Tidak dapat terhubung ke server untuk verifikasi PIN.');
      } finally {
        setBusy(false);
      }
    },
    [busy, isOffline, onUnlock, overrideMode, overrideUsername, pin]
  );

  return (
    <dialog
      ref={dialogRef}
      id="cashier-lock-dialog"
      aria-labelledby="cashier-lock-title"
      onCancel={e => e.preventDefault()}
      {...({ closedby: 'none' } as React.DialogHTMLAttributes<HTMLDialogElement>)}
      className="m-auto w-full max-w-sm rounded-2xl border border-outline-variant bg-surface-container p-6 text-on-surface shadow-2xl overscroll-contain backdrop:bg-black/80 backdrop:backdrop-blur-md"
    >
      <div className="flex flex-col items-center gap-4">
        <div className="flex flex-col items-center gap-1 text-center">
          <span className="h-12 w-12 rounded-2xl bg-primary-container text-on-primary-container flex items-center justify-center mb-1">
            <Lock size={22} aria-hidden="true" />
          </span>
          <h2 id="cashier-lock-title" className="font-heading text-lg font-semibold text-on-surface">
            Layar Kasir Terkunci
          </h2>
          <p className="text-xs text-on-surface-variant">
            {overrideMode
              ? 'Masukkan kredensial Owner / Admin Cabang'
              : `${userName} (${userRoleLabel}) · Keranjang & shift tetap aman`}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="w-full flex flex-col gap-3">
          {overrideMode && (
            <div className="flex flex-col gap-1">
              <label htmlFor="lock-override-username" className="text-xs font-medium text-on-surface-variant">
                Username Owner / Admin Cabang
              </label>
              <input
                id="lock-override-username"
                type="text"
                autoComplete="username"
                value={overrideUsername}
                onChange={e => {
                  setOverrideUsername(e.target.value);
                  setError(null);
                }}
                disabled={busy}
                placeholder="owner / admin"
                className="min-h-[42px] rounded-lg border border-outline-variant bg-surface-dim px-3 py-2 text-sm text-on-surface focus:border-primary outline-none"
              />
            </div>
          )}

          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="lock-pin-input" className="text-xs font-medium text-on-surface-variant">
                {overrideMode ? 'Password / PIN Owner' : 'Password / PIN Akun'}
              </label>
              <span className="font-mono text-[11px] tabular-nums text-on-surface-variant">
                {pin.length}/{MAX_PIN_LENGTH}
              </span>
            </div>
            <p id="lock-pin-hint" className="text-[11px] text-on-surface-variant leading-snug">
              Gunakan keyboard untuk huruf &amp; angka (min. 6 karakter; PIN lama min. 4 karakter).
            </p>
            <div className="relative">
              <input
                ref={inputRef}
                id="lock-pin-input"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                maxLength={MAX_PIN_LENGTH}
                aria-describedby={error ? 'lock-pin-hint lock-pin-error' : 'lock-pin-hint'}
                aria-invalid={error ? 'true' : 'false'}
                value={pin}
                onChange={e => {
                  setPin(e.target.value.slice(0, MAX_PIN_LENGTH));
                  setError(null);
                }}
                onKeyDown={e => {
                  if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) {
                    if (e.key === 'Enter') e.preventDefault();
                  }
                }}
                disabled={busy}
                placeholder={overrideMode ? 'Password / PIN Owner' : 'Ketik PIN atau Password'}
                className="min-h-[44px] w-full rounded-lg border border-outline-variant bg-surface-dim pl-3.5 pr-11 py-2 font-mono text-sm text-on-surface focus:border-primary outline-none"
              />
              <button
                type="button"
                aria-label={showPassword ? 'Sembunyikan password' : 'Tampilkan password'}
                aria-pressed={showPassword}
                onClick={() => setShowPassword(prev => !prev)}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 min-w-[34px] min-h-[34px] rounded-md text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high flex items-center justify-center cursor-pointer"
              >
                {showPassword ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
              </button>
            </div>
          </div>

          {error && (
            <div
              id="lock-pin-error"
              role="alert"
              className="rounded-lg border border-error/30 bg-error-container px-3 py-2 text-xs text-on-error-container text-center"
            >
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={busy || pin.length < MIN_PIN_LENGTH}
            className="min-h-[46px] w-full rounded-xl bg-primary hover:bg-primary-hover text-on-primary text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer transition-colors mt-1"
          >
            <ShieldCheck size={16} aria-hidden="true" />
            <span>{busy ? 'Memverifikasi…' : 'Buka Kunci'}</span>
          </button>
        </form>

        <div className="w-full flex items-center justify-between gap-2 pt-2 border-t border-outline-variant text-xs">
          <button
            type="button"
            onClick={() => {
              setOverrideMode(prev => !prev);
              setError(null);
              setPin('');
            }}
            className="inline-flex items-center gap-1 text-on-surface-variant hover:text-on-surface cursor-pointer"
          >
            <UserCog size={14} aria-hidden="true" />
            <span>{overrideMode ? 'Gunakan PIN Saya' : 'Override Owner'}</span>
          </button>

          {canForceLogout && (
            confirmLogout ? (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={onForceLogout}
                  className="text-error font-semibold hover:underline cursor-pointer"
                >
                  Ya, Keluar
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmLogout(false)}
                  className="text-on-surface-variant hover:text-on-surface cursor-pointer"
                >
                  Batal
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmLogout(true)}
                className="inline-flex items-center gap-1 text-error hover:underline cursor-pointer"
              >
                <LogOut size={14} aria-hidden="true" />
                <span>Ganti Akun</span>
              </button>
            )
          )}
        </div>
        {!canForceLogout && (
          <p className="w-full rounded-lg border border-warning/30 bg-warning-container/40 px-3 py-2 text-[0.6875rem] text-on-warning-container text-center leading-snug">
            Shift kasir masih aktif — buka layar dengan PIN kasir atau PIN Pemilik/Admin untuk menutup shift terlebih dahulu.
          </p>
        )}
      </div>
    </dialog>
  );
}
