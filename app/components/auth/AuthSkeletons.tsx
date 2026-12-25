import React from 'react';
import AuthLoadingStatusEffect from '@/components/auth/AuthLoadingStatusEffect';

/**
 * Pixel-matched loading skeleton for `/signup` (Row 1 two-column grid on `sm+`,
 * three `h-10` input rows, consent checkbox row, `h-10` CTA, and footer link).
 * Avoids `<h1>` and `<input>` elements so Next.js route announcer and DevTools stay clean.
 *
 * @returns Non-interactive skeleton matching `SignupFormView` geometry.
 * @example
 * <SignupSkeleton />
 */
export function SignupSkeleton() {
  return (
    <div className="login-form-stage auth-form-stage--signup">
      <AuthLoadingStatusEffect message="Memuat formulir pendaftaran usaha..." />
      <section
        className="login-form-inner signup-form-inner auth-skeleton"
        aria-busy="true"
        inert
        aria-hidden="true"
      >
        <div className="login-heading-fluid font-heading font-bold auth-skeleton-bar auth-skeleton-heading">
          Mulai usaha Anda
        </div>
        <div className="text-sm mt-1 auth-skeleton-bar auth-skeleton-subtitle">
          Uji coba gratis 14 hari · Tanpa kartu kredit.
        </div>

        <div className="signup-form-stack !mt-3 !gap-2.5">
          {/* Row 1: Owner Full Name + Store Name */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="flex flex-col gap-1 min-w-0">
              <span className="text-xs sm:text-sm font-medium auth-skeleton-bar auth-skeleton-label">
                Nama lengkap pemilik
              </span>
              <div className="auth-skeleton-control auth-skeleton-control--field w-full h-10 rounded-lg border border-transparent" />
            </div>
            <div className="flex flex-col gap-1 min-w-0">
              <span className="text-xs sm:text-sm font-medium auth-skeleton-bar auth-skeleton-label">
                Nama usaha / toko
              </span>
              <div className="auth-skeleton-control auth-skeleton-control--field w-full h-10 rounded-lg border border-transparent" />
            </div>
          </div>

          {/* Row 2: Email + right hint */}
          <div className="flex flex-col gap-1">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-xs sm:text-sm font-medium auth-skeleton-bar auth-skeleton-label-sm">
                Alamat email
              </span>
              <span className="text-xs auth-skeleton-bar auth-skeleton-hint">
                Untuk masuk akun pemilik
              </span>
            </div>
            <div className="auth-skeleton-control auth-skeleton-control--field w-full h-10 rounded-lg border border-transparent" />
          </div>

          {/* Row 3: New Password + right hint */}
          <div className="flex flex-col gap-1">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-xs sm:text-sm font-medium auth-skeleton-bar auth-skeleton-label-sm">
                Password baru
              </span>
              <span className="text-xs auth-skeleton-bar auth-skeleton-hint">
                Min. 8 karakter (huruf &amp; angka)
              </span>
            </div>
            <div className="auth-skeleton-control auth-skeleton-control--field w-full h-10 rounded-lg border border-transparent" />
          </div>

          {/* Row 4: Legal Terms & Privacy consent */}
          <div className="flex flex-col gap-1">
            <div className="flex items-start gap-2.5 min-h-[44px] py-1">
              <span className="auth-skeleton-control mt-0.5 w-4 h-4 shrink-0 rounded" />
              <span className="flex-1 text-xs leading-relaxed auth-skeleton-bar auth-skeleton-consent">
                Saya menyetujui Syarat &amp; Ketentuan dan Kebijakan Privasi
              </span>
            </div>
          </div>

          <div className="auth-skeleton-control auth-skeleton-control--field mt-0.5 w-full h-10 rounded-lg" />

          <div className="flex items-center justify-center min-h-[max(2rem,var(--target-size))]">
            <span className="text-sm auth-skeleton-bar auth-skeleton-footer">
              Sudah punya akun? Masuk
            </span>
          </div>
        </div>
      </section>
    </div>
  );
}

/**
 * Pixel-matched loading skeleton for `/login` (`460px` container, two `h-12` fields,
 * remember-me / forgot-password row, `h-12` CTA, and footer link).
 *
 * @returns Non-interactive skeleton matching `LoginFormView` geometry.
 * @example
 * <LoginSkeleton />
 */
export function LoginSkeleton() {
  return (
    <div className="login-form-stage auth-form-stage--login">
      <AuthLoadingStatusEffect message="Memuat halaman masuk..." />
      <section
        className="login-form-inner auth-skeleton"
        aria-busy="true"
        inert
        aria-hidden="true"
      >
        <div className="login-heading-fluid font-heading font-bold auth-skeleton-bar auth-skeleton-heading">
          Selamat datang kembali
        </div>
        <div className="text-sm sm:text-base mt-2.5 auth-skeleton-bar auth-skeleton-subtitle">
          Masuk ke akun Anda
        </div>

        <div className="login-form-stack">
          <div className="flex flex-col gap-2">
            <span className="text-sm font-medium auth-skeleton-bar auth-skeleton-label">
              Username atau Email
            </span>
            <div className="auth-skeleton-control auth-skeleton-control--field w-full h-12 rounded-lg border border-transparent" />
          </div>

          <div className="flex flex-col gap-2">
            <span className="text-sm font-medium auth-skeleton-bar auth-skeleton-label">
              Password / PIN
            </span>
            <div className="auth-skeleton-control auth-skeleton-control--field w-full h-12 rounded-lg border border-transparent" />
          </div>

          <div className="flex items-center justify-between gap-3 -my-1 min-h-[44px]">
            <div className="inline-flex items-center gap-2.5">
              <span className="auth-skeleton-control w-4 h-4 shrink-0 rounded" />
              <span className="text-sm font-medium auth-skeleton-bar auth-skeleton-remember">
                Ingat selama 30 hari
              </span>
            </div>
            <span className="text-sm font-medium auth-skeleton-bar auth-skeleton-link">
              Lupa password?
            </span>
          </div>

          <div className="auth-skeleton-control auth-skeleton-control--field mt-1 w-full h-12 rounded-lg" />

          <div className="pt-1 flex justify-center">
            <span className="inline-flex items-center min-h-[max(2rem,var(--target-size))]">
              <span className="text-sm auth-skeleton-bar auth-skeleton-footer">
                Belum punya akun usaha? Daftar gratis
              </span>
            </span>
          </div>
        </div>
      </section>
    </div>
  );
}

/**
 * Pixel-matched loading skeleton for `/forgot-password` (notice callout, one `h-12` field,
 * `h-12` CTA, and centered back link).
 *
 * @returns Non-interactive skeleton matching `ForgotPasswordFormView` geometry.
 * @example
 * <ForgotPasswordSkeleton />
 */
export function ForgotPasswordSkeleton() {
  return (
    <div className="login-form-stage auth-form-stage--login">
      <AuthLoadingStatusEffect message="Memuat formulir lupa password..." />
      <section
        className="login-form-inner auth-skeleton"
        aria-busy="true"
        inert
        aria-hidden="true"
      >
        <div className="login-heading-fluid font-heading font-bold auth-skeleton-bar auth-skeleton-heading">
          Reset password
        </div>
        <div className="text-sm sm:text-base mt-2.5 auth-skeleton-bar auth-skeleton-subtitle">
          Masukkan email atau username akun Anda.
        </div>

        <div className="mt-2 rounded-lg border border-transparent px-3 py-2">
          <div className="text-xs leading-relaxed auth-skeleton-bar auth-skeleton-bar--multiline">
            Akun tanpa alamat email harus direset oleh Pemilik Toko.
          </div>
        </div>

        <div className="login-form-stack">
          <div className="flex flex-col gap-2">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-sm font-medium auth-skeleton-bar auth-skeleton-label-sm">
                Username atau Email
              </span>
              <span className="text-xs auth-skeleton-bar auth-skeleton-hint">
                Tautan berlaku 15 menit
              </span>
            </div>
            <div className="auth-skeleton-control auth-skeleton-control--field w-full h-12 rounded-lg border border-transparent" />
          </div>

          <div className="auth-skeleton-control auth-skeleton-control--field mt-1 w-full h-12 rounded-lg" />

          <div className="pt-1 flex justify-center">
            <span className="inline-flex items-center min-h-[max(2rem,var(--target-size))]">
              <span className="text-sm auth-skeleton-bar auth-skeleton-footer">
                Kembali ke halaman masuk
              </span>
            </span>
          </div>
        </div>
      </section>
    </div>
  );
}

/**
 * Pixel-matched loading skeleton for `/reset-password` (one `h-12` field,
 * `h-12` CTA, and centered back link).
 *
 * @returns Non-interactive skeleton matching `ResetPasswordFormView` geometry.
 * @example
 * <ResetPasswordSkeleton />
 */
export function ResetPasswordSkeleton() {
  return (
    <div className="login-form-stage auth-form-stage--login">
      <AuthLoadingStatusEffect message="Memuat formulir reset password..." />
      <section
        className="login-form-inner auth-skeleton"
        aria-busy="true"
        inert
        aria-hidden="true"
      >
        <div className="login-heading-fluid font-heading font-bold auth-skeleton-bar auth-skeleton-heading">
          Buat password baru
        </div>
        <div className="text-sm sm:text-base mt-2.5 auth-skeleton-bar auth-skeleton-subtitle">
          Masukkan password baru akun Anda.
        </div>

        <div className="login-form-stack">
          <div className="flex flex-col gap-2">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-sm font-medium auth-skeleton-bar auth-skeleton-label-sm">
                Password baru
              </span>
              <span className="text-xs auth-skeleton-bar auth-skeleton-hint">
                Min. 8 karakter (huruf &amp; angka)
              </span>
            </div>
            <div className="auth-skeleton-control auth-skeleton-control--field w-full h-12 rounded-lg border border-transparent" />
          </div>

          <div className="auth-skeleton-control auth-skeleton-control--field mt-1 w-full h-12 rounded-lg" />

          <div className="pt-1 flex justify-center">
            <span className="inline-flex items-center min-h-[max(2rem,var(--target-size))]">
              <span className="text-sm auth-skeleton-bar auth-skeleton-footer">
                Kembali ke halaman masuk
              </span>
            </span>
          </div>
        </div>
      </section>
    </div>
  );
}
