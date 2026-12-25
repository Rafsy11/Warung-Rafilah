'use client';

import React, { useState, useCallback, useRef, useEffect } from 'react';
import Link from 'next/link';
import { AlertCircle, CheckCircle2, ArrowLeft } from 'lucide-react';

const MIN_IDENTIFIER_LENGTH = 3;
const MAX_IDENTIFIER_LENGTH = 254;
const IDENTIFIER_PATTERN = /^[a-zA-Z0-9._@+-]+$/;
const SHAKE_DURATION_MS = 450;
const LIVE_ANNOUNCE_DELAY_MS = 450;
const DEFAULT_LOCKOUT_SECONDS = 60;
const LOCKOUT_TICK_MS = 1000;

function getIdentifierError(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return 'Username atau email wajib diisi.';
  if (trimmed.length < MIN_IDENTIFIER_LENGTH) {
    return `Username atau email minimal ${MIN_IDENTIFIER_LENGTH} karakter.`;
  }
  if (!IDENTIFIER_PATTERN.test(trimmed)) {
    return 'Format username atau email tidak valid.';
  }
  return '';
}

/**
 * Self-service password reset request form rendered inside `AuthSplitShell`.
 * Displays a neutral confirmation message regardless of account existence to prevent
 * user enumeration, with post-interaction validation and accessible live announcements.
 *
 * @example
 * <ForgotPasswordFormView />
 */
export default function ForgotPasswordFormView() {
  const identifierRef = useRef<HTMLInputElement>(null);
  const announceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [identifier, setIdentifier] = useState('');
  const [loading, setLoading] = useState(false);
  const [serverError, setServerError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [shake, setShake] = useState(false);
  const [lockoutSeconds, setLockoutSeconds] = useState(0);
  const [touched, setTouched] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [liveAnnouncement, setLiveAnnouncement] = useState('');

  const identifierError = touched || submitted ? getIdentifierError(identifier) : '';

  const announcePolite = useCallback((message: string) => {
    if (announceTimerRef.current) clearTimeout(announceTimerRef.current);
    setLiveAnnouncement('');
    if (!message) return;
    announceTimerRef.current = setTimeout(() => {
      setLiveAnnouncement(message);
    }, LIVE_ANNOUNCE_DELAY_MS);
  }, []);

  useEffect(() => {
    if (window.matchMedia('(pointer: fine)').matches) {
      identifierRef.current?.focus();
    }
    return () => {
      if (announceTimerRef.current) clearTimeout(announceTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (lockoutSeconds <= 0) return;
    const timer = setInterval(() => {
      setLockoutSeconds(prev => {
        if (prev <= 1) {
          setServerError('');
          return 0;
        }
        return prev - 1;
      });
    }, LOCKOUT_TICK_MS);
    return () => clearInterval(timer);
  }, [lockoutSeconds]);

  const triggerShake = useCallback(() => {
    setShake(false);
    requestAnimationFrame(() => {
      setShake(true);
      setTimeout(() => setShake(false), SHAKE_DURATION_MS);
    });
  }, []);

  const handleBlur = useCallback(() => {
    if (!identifier && !submitted) return;
    setTouched(true);
    const err = getIdentifierError(identifier);
    if (err) announcePolite(`Username atau email: ${err}`);
  }, [identifier, submitted, announcePolite]);

  const handleSubmit = useCallback(
    async (e: React.FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      if (loading || lockoutSeconds > 0) return;

      setSubmitted(true);
      setTouched(true);
      setServerError('');
      setSuccessMessage('');

      const nextErr = getIdentifierError(identifier);
      if (nextErr) {
        identifierRef.current?.focus();
        triggerShake();
        return;
      }

      setLoading(true);
      try {
        const res = await fetch('/api/auth/forgot-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ identifier: identifier.trim() }),
        });

        let data: { ok?: boolean; message?: string; error?: { message?: string } | string } = {};
        try {
          data = await res.json();
        } catch {
          // Non-JSON response handled below
        }

        if (!res.ok) {
          const retryAfter = res.headers.get('Retry-After');
          if (res.status === 429 && retryAfter) {
            setLockoutSeconds(parseInt(retryAfter, 10) || DEFAULT_LOCKOUT_SECONDS);
          }
          const message =
            typeof data.error === 'string'
              ? data.error
              : data.error?.message || 'Gagal memproses permintaan reset password.';
          setServerError(message);
          triggerShake();
          return;
        }

        setSuccessMessage(
          data.message || 'Jika email atau akun terdaftar dan aktif, tautan reset telah dikirim.'
        );
      } catch {
        setServerError('Koneksi ke server terputus. Periksa jaringan.');
        triggerShake();
      } finally {
        setLoading(false);
      }
    },
    [identifier, loading, lockoutSeconds, triggerShake]
  );

  const describedBy = identifierError
    ? 'forgot-identifier-hint forgot-identifier-error'
    : 'forgot-identifier-hint';

  return (
    <>
      <div className="login-form-stage auth-form-stage--login">
        <div className={`login-form-inner ${shake ? 'login-shake' : ''}`}>
          <h1
            id="forgot-password-heading"
            className="login-heading-fluid font-heading font-bold text-on-surface"
          >
            Reset password
          </h1>
          <p className="text-sm sm:text-base text-on-surface-variant mt-2.5">
            Masukkan email atau username akun Anda untuk menerima tautan reset password.
          </p>
          <p className="text-xs text-on-surface-variant mt-2 rounded-lg border border-outline-variant bg-surface-container-low px-3 py-2 leading-relaxed">
            Akun tanpa alamat email (misalnya akun seed <code className="font-mono text-on-surface">admin</code> atau staf tanpa email) tidak dapat menerima tautan reset melalui email dan harus direset oleh Pemilik Toko atau melalui CLI administrator.
          </p>

          <form
            onSubmit={handleSubmit}
            noValidate
            aria-labelledby="forgot-password-heading"
            className="login-form-stack"
          >
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                <label
                  htmlFor="forgot-identifier"
                  className="text-sm font-medium text-on-surface"
                >
                  Username atau Email
                </label>
                <span id="forgot-identifier-hint" className="text-xs text-on-surface-variant">
                  Tautan berlaku 15 menit
                </span>
              </div>
              <input
                ref={identifierRef}
                id="forgot-identifier"
                name="identifier"
                type="text"
                autoComplete="username"
                enterKeyHint="send"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                required
                minLength={MIN_IDENTIFIER_LENGTH}
                maxLength={MAX_IDENTIFIER_LENGTH}
                pattern="[a-zA-Z0-9._@+\-]+"
                aria-invalid={identifierError ? 'true' : 'false'}
                aria-describedby={describedBy}
                value={identifier}
                onChange={e => {
                  setIdentifier(e.target.value);
                  if (serverError) setServerError('');
                }}
                onBlur={handleBlur}
                placeholder="nama@usaha.com atau username"
                disabled={loading || lockoutSeconds > 0}
                className="login-field-input w-full h-12 rounded-lg bg-transparent dark:bg-[#0D0E12] px-4 text-base text-on-surface disabled:opacity-50"
              />
              {identifierError && (
                <p id="forgot-identifier-error" className="flex items-start gap-1.5 text-xs text-error">
                  <AlertCircle size={13} className="shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{identifierError}</span>
                </p>
              )}
            </div>

            {successMessage && (
              <div
                role="status"
                aria-live="polite"
                className="flex items-start gap-2 rounded-lg px-3.5 py-2.5 text-xs bg-primary/10 text-on-surface border border-primary/30"
              >
                <CheckCircle2 size={15} className="shrink-0 mt-0.5 text-primary dark:text-signal-teal" aria-hidden="true" />
                <span>{successMessage}</span>
              </div>
            )}

            {serverError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg px-3.5 py-2.5 text-xs bg-error-container text-on-error-container border border-error/25"
              >
                <AlertCircle size={14} className="shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  {serverError}
                  {lockoutSeconds > 0 ? ` (${lockoutSeconds} detik)` : ''}
                </span>
              </div>
            )}

            <button
              id="btn-forgot-submit"
              type="submit"
              disabled={loading || lockoutSeconds > 0}
              aria-busy={loading}
              className="mt-1 w-full h-12 bg-primary hover:bg-primary-hover text-on-primary font-semibold text-sm sm:text-base rounded-lg px-4 flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {lockoutSeconds > 0 ? (
                <span className="font-mono tabular-nums">Tunggu {lockoutSeconds} detik</span>
              ) : loading ? (
                <>
                  <progress aria-label="Mengirim tautan reset" className="login-spinner" />
                  <span>Mengirim...</span>
                </>
              ) : (
                'Kirim Tautan Reset'
              )}
            </button>

            <p className="text-center text-sm text-on-surface-variant pt-1">
              <Link
                href="/login"
                prefetch={true}
                className="inline-flex items-center gap-1.5 min-h-[max(2rem,var(--target-size))] px-2 rounded-md font-medium text-primary dark:text-signal-teal hover:underline underline-offset-4"
              >
                <ArrowLeft size={15} aria-hidden="true" />
                <span>Kembali ke halaman masuk</span>
              </Link>
            </p>
          </form>
        </div>
      </div>

      <div className="visually-hidden" aria-live="polite" aria-atomic="true">
        {liveAnnouncement}
      </div>
    </>
  );
}
