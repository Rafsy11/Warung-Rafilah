'use client';

import React, { useRef } from 'react';
import { ImagePlus, Loader2, Trash2 } from 'lucide-react';

export interface ProofPhotoState {
  dataUrl: string;
  byteSize: number;
}

export interface ProofPhotoFieldProps {
  id: string;
  value: ProofPhotoState | null;
  compressing: boolean;
  disabled?: boolean;
  required?: boolean;
  label?: string;
  onChange: (file: File | null) => void;
  onClear: () => void;
}

/**
 * Shared receipt/goods proof photo picker with thumbnail preview and replace/remove controls.
 * Used across Warehouse stock receiving and Product Batch creation (`QA2-11`).
 */
export default function ProofPhotoField({
  id,
  value,
  compressing,
  disabled = false,
  required = true,
  label = 'Foto Bukti Penerimaan (Nota / Fisik Barang)',
  onChange,
  onClear,
}: ProofPhotoFieldProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-xs font-semibold text-on-surface">
        {label}{' '}
        {required ? (
          <span className="text-error whitespace-nowrap">*</span>
        ) : (
          <span className="text-on-surface-variant font-normal">(opsional)</span>
        )}
      </label>
      <input
        ref={inputRef}
        id={id}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        capture="environment"
        disabled={disabled || compressing}
        onChange={e => {
          const file = e.target.files?.[0] ?? null;
          e.target.value = '';
          onChange(file);
        }}
        className="sr-only"
      />
      {value ? (
        <div className="rounded-lg border border-outline-variant bg-surface-dim p-2.5 flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={value.dataUrl}
            alt="Pratinjau foto bukti penerimaan"
            className="w-16 h-16 rounded-md object-cover border border-outline-variant shrink-0"
          />
          <div className="min-w-0 flex-1 text-xs">
            <div className="font-semibold text-on-surface">Foto bukti siap dikirim</div>
            <div className="text-[0.6875rem] text-on-surface-variant font-mono tabular-nums mt-0.5">
              {Math.max(1, Math.round(value.byteSize / 1024))} KB (JPG terkompresi)
            </div>
            <div className="flex flex-wrap items-center gap-2 mt-1.5">
              <button
                type="button"
                disabled={disabled || compressing}
                onClick={() => inputRef.current?.click()}
                className="text-[0.6875rem] font-semibold text-primary dark:text-signal-teal hover:underline cursor-pointer"
              >
                Ganti Foto
              </button>
              <button
                type="button"
                disabled={disabled || compressing}
                onClick={onClear}
                className="inline-flex items-center gap-1 text-[0.6875rem] font-semibold text-error hover:underline cursor-pointer"
              >
                <Trash2 size={11} aria-hidden="true" />
                <span>Hapus</span>
              </button>
            </div>
          </div>
        </div>
      ) : (
        <button
          type="button"
          disabled={disabled || compressing}
          onClick={() => inputRef.current?.click()}
          className="w-full rounded-lg border border-dashed border-outline-variant bg-surface-dim hover:bg-surface-container-high px-3 py-3 text-xs text-on-surface-variant flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
        >
          {compressing ? (
            <>
              <Loader2 size={15} className="animate-spin" aria-hidden="true" />
              <span>Mengompres foto bukti...</span>
            </>
          ) : (
            <>
              <ImagePlus size={16} className="text-signal-teal shrink-0" aria-hidden="true" />
              <span className="font-medium text-on-surface">
                Ambil Foto Kamera / Pilih Gambar (Maks. 450 KB setelah kompres)
              </span>
            </>
          )}
        </button>
      )}
    </div>
  );
}
