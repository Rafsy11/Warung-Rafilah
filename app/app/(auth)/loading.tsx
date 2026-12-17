import React from 'react';

/**
 * Auth-scoped loading skeleton rendered inside `AuthSplitShell` during `/login` <-> `/signup`
 * transitions, preventing the root POS workspace loader from replacing the split shell.
 */
export default function AuthLoading() {
  return (
    <div className="login-form-stage auth-form-stage--signup">
      <p className="visually-hidden" role="status" aria-live="polite">
        Memuat formulir autentikasi...
      </p>
      <section
        className="login-form-inner signup-form-inner auth-skeleton"
        aria-busy="true"
        inert
        aria-hidden="true"
      >
        <h1 className="login-heading-fluid font-heading font-bold">Memuat formulir</h1>
        <p className="text-sm mt-1.5">Menyiapkan halaman autentikasi akun usaha Anda.</p>

        <div className="signup-form-stack">
          <div className="flex flex-col gap-1.5">
            <span className="auth-skeleton-label text-sm font-medium">Label bidang</span>
            <input
              type="text"
              readOnly
              tabIndex={-1}
              className="w-full h-11 rounded-lg border border-transparent px-4"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="auth-skeleton-label text-sm font-medium">Label bidang kedua</span>
            <input
              type="text"
              readOnly
              tabIndex={-1}
              className="w-full h-11 rounded-lg border border-transparent px-4"
            />
          </div>
          <button
            type="button"
            tabIndex={-1}
            className="mt-1 w-full h-11 rounded-lg px-4 font-semibold text-sm"
          >
            Lanjutkan
          </button>
        </div>
      </section>
    </div>
  );
}
