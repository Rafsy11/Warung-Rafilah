"use client";

import React from 'react';
import { HelpCircle, KeyRound, ShieldAlert, UserCog } from 'lucide-react';
import ModalDialog from '@/components/ui/ModalDialog';

interface LoginHelpDialogProps {
  open: boolean;
  onClose: () => void;
  storeName: string;
}

/**
 * Native top-layer help dialog explaining PIN recovery steps for cashiers and owners
 * on local/UMKM POS deployments without external email reset.
 *
 * @param props.open Controls native `<dialog>` visibility.
 * @param props.onClose Callback invoked when dismissed.
 * @param props.storeName Active merchant name shown in context copy.
 * @example <LoginHelpDialog open={helpOpen} onClose={() => setHelpOpen(false)} storeName="Toko Makmur" />
 */
export default function LoginHelpDialog({ open, onClose, storeName }: LoginHelpDialogProps) {
  return (
    <ModalDialog
      id="login-help-dialog"
      open={open}
      onClose={onClose}
      title="Bantuan Akses & Reset PIN"
      icon={<HelpCircle size={18} aria-hidden="true" />}
      maxWidth="28rem"
      footer={
        <button
          type="button"
          onClick={onClose}
          className="bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold rounded-lg px-5 py-2.5 transition-colors cursor-pointer"
        >
          Mengerti
        </button>
      }
    >
      <div className="flex flex-col gap-3.5 text-sm text-on-surface-variant">
        <p className="text-xs leading-relaxed">
          Akses akun untuk <span className="font-semibold text-on-surface break-words">{storeName}</span> dikelola langsung secara lokal demi menjaga keamanan kasir.
        </p>

        <div className="flex items-start gap-3 p-3.5 rounded-xl bg-surface-container-low border border-outline-variant">
          <span className="w-8 h-8 rounded-lg bg-primary-container text-on-primary-container flex items-center justify-center shrink-0 mt-0.5">
            <UserCog size={16} aria-hidden="true" />
          </span>
          <div className="flex flex-col gap-1">
            <h3 className="text-xs font-semibold text-on-surface">Untuk Kasir / Staf</h3>
            <p className="text-xs leading-relaxed">
              Minta Owner membuka menu <span className="font-semibold text-on-surface">Admin → Karyawan &amp; Akses</span> untuk mengatur ulang PIN akun Anda.
            </p>
          </div>
        </div>

        <div className="flex items-start gap-3 p-3.5 rounded-xl bg-surface-container-low border border-outline-variant">
          <span className="w-8 h-8 rounded-lg bg-surface-container-high text-signal-teal flex items-center justify-center shrink-0 mt-0.5">
            <KeyRound size={16} aria-hidden="true" />
          </span>
          <div className="flex flex-col gap-1">
            <h3 className="text-xs font-semibold text-on-surface">Untuk Pemilik Toko (Owner)</h3>
            <p className="text-xs leading-relaxed">
              Pastikan <span className="font-semibold text-on-surface">Caps Lock</span> nonaktif dan username sesuai (huruf kecil/angka/titik). Jika akses Owner tetap terkunci, reset PIN dapat dilakukan melalui terminal server POS lokal.
            </p>
          </div>
        </div>

        <div className="flex items-start gap-2.5 px-3 py-2.5 rounded-lg bg-warning-container/60 border border-warning/25 text-on-warning-container text-xs">
          <ShieldAlert size={15} className="shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            Batas keamanan: 5 kali salah percobaan akan mengunci akun sementara selama 5 menit.
          </span>
        </div>
      </div>
    </ModalDialog>
  );
}
