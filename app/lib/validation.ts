import { z } from 'zod';

const PASSWORD_COMPLEXITY_REGEX = /^(?=.*[A-Za-z])(?=.*\d).+$/;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Auth validation schemas (supports both legacy username and SaaS email login)
export const loginSchema = z.object({
  username: z.string()
    .trim()
    .min(3, 'Username atau email minimal 3 karakter')
    .max(254, 'Username atau email maksimal 254 karakter')
    .regex(/^[a-zA-Z0-9._@+-]+$/, 'Format username atau email tidak valid'),
  pin: z.string()
    .min(4, 'Password/PIN minimal 4 karakter')
    .max(64, 'Password/PIN maksimal 64 karakter'),
  rememberMe: z.boolean().optional().default(false),
});

export const signupSchema = z.object({
  fullName: z.string()
    .trim()
    .min(2, 'Nama lengkap minimal 2 karakter')
    .max(100, 'Nama lengkap maksimal 100 karakter'),
  storeName: z.string()
    .trim()
    .min(2, 'Nama usaha minimal 2 karakter')
    .max(120, 'Nama usaha maksimal 120 karakter'),
  email: z.string()
    .trim()
    .toLowerCase()
    .max(254, 'Email maksimal 254 karakter')
    .email('Masukkan alamat email yang valid (contoh: nama@usaha.com)'),
  password: z.string()
    .min(8, 'Password minimal 8 karakter')
    .max(64, 'Password maksimal 64 karakter')
    .regex(PASSWORD_COMPLEXITY_REGEX, 'Password harus mengandung minimal 1 huruf dan 1 angka'),
  acceptedTerms: z.boolean()
    .optional()
    .refine(val => val !== false, {
      message: 'Anda wajib menyetujui Syarat & Ketentuan serta Kebijakan Privasi.',
    }),
});

export const createOutletSchema = z.object({
  name: z.string()
    .trim()
    .min(2, 'Nama cabang minimal 2 karakter')
    .max(120, 'Nama cabang maksimal 120 karakter'),
  subtitle: z.string()
    .trim()
    .max(160, 'Subjudul cabang maksimal 160 karakter')
    .optional(),
  address: z.string()
    .trim()
    .max(300, 'Alamat cabang maksimal 300 karakter')
    .optional(),
  phone: z.string()
    .trim()
    .max(40, 'Nomor telepon maksimal 40 karakter')
    .optional(),
  receipt_paper_width: z.union([z.literal(58), z.literal(80)]).optional(),
  split_payment_enabled: z.boolean().optional(),
  transfer_payment_enabled: z.boolean().optional(),
});

export const updateOutletSchema = z.object({
  name: z.string().trim().min(2, 'Nama cabang minimal 2 karakter').max(120).optional(),
  subtitle: z.string().trim().max(160).optional(),
  address: z.string().trim().max(300).optional(),
  phone: z.string().trim().max(40).optional(),
  is_active: z.boolean().optional(),
}).refine(
  data => Object.values(data).some(v => v !== undefined),
  { message: 'Sertakan minimal satu perubahan cabang.' }
);

export const switchOutletSchema = z.object({
  outlet_id: z.string().trim().regex(UUID_REGEX, 'ID cabang tidak valid'),
});

export const closeAccountSchema = z.object({
  password: z.string()
    .min(4, 'Password wajib diisi untuk konfirmasi')
    .max(64, 'Password tidak valid'),
  confirmText: z.string()
    .trim()
    .refine(val => val.toLowerCase() === 'tutup', {
      message: 'Ketik kata "TUTUP" untuk mengonfirmasi penonaktifan akun usaha.',
    }),
});

/**
 * Validates untrusted request payloads against a Zod schema and returns a friendly message on failure.
 *
 * @param schema - Zod schema to parse against.
 * @param data - Untrusted input value.
 * @returns Discriminated union with parsed data or first validation message.
 * @example
 * const result = validateRequest(loginSchema, body);
 */
export function validateRequest<T>(
  schema: z.ZodSchema<T>,
  data: unknown
): { success: true; data: T } | { success: false; error: string } {
  const parsed = schema.safeParse(data);
  if (parsed.success) {
    return { success: true, data: parsed.data };
  }
  return {
    success: false,
    error: parsed.error.issues[0]?.message || 'Input tidak valid.',
  };
}
