export const MAX_PROOF_IMAGE_BYTES = 450 * 1024;
const ALLOWED_PROOF_DATA_URL_RE = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/;

export interface ProofImageValidationResult {
  ok: true;
  dataUrl: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  byteSize: number;
}

export interface ProofImageValidationError {
  ok: false;
  message: string;
}

/**
 * Validates a base64 data URL for proof-of-receipt photos uploaded on warehouse stock-in.
 * Strictly allows `image/jpeg`, `image/png`, or `image/webp` and caps decoded size at 450 KB.
 *
 * @param raw - Unknown client-supplied value expected to be a data URL string.
 * @returns Validated metadata or a user-facing Indonesian validation error.
 * @example
 * const res = validateProofImageDataUrl(body.proofImageData);
 * if (!res.ok) return apiError('validation_error', res.message, 400);
 */
export function validateProofImageDataUrl(
  raw: unknown
): ProofImageValidationResult | ProofImageValidationError {
  if (typeof raw !== 'string' || raw.trim() === '') {
    return { ok: false, message: 'Foto bukti penerimaan barang wajib dilampirkan.' };
  }
  const trimmed = raw.trim();
  const match = ALLOWED_PROOF_DATA_URL_RE.exec(trimmed);
  if (!match) {
    return {
      ok: false,
      message: 'Format foto bukti tidak valid. Gunakan gambar JPG, PNG, atau WebP.',
    };
  }

  const subtype = match[1] as 'jpeg' | 'png' | 'webp';
  const base64Payload = match[2];
  const padding = base64Payload.endsWith('==') ? 2 : base64Payload.endsWith('=') ? 1 : 0;
  const byteSize = Math.floor((base64Payload.length * 3) / 4) - padding;

  if (!Number.isFinite(byteSize) || byteSize <= 0) {
    return { ok: false, message: 'Isi file foto bukti tidak dapat dibaca.' };
  }
  if (byteSize > MAX_PROOF_IMAGE_BYTES) {
    return {
      ok: false,
      message: 'Ukuran foto bukti melebihi batas 450 KB. Ambil ulang atau kompres gambar.',
    };
  }

  return {
    ok: true,
    dataUrl: trimmed,
    mimeType: `image/${subtype}`,
    byteSize,
  };
}
