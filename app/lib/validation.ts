import { z } from 'zod';

// Auth validation schemas
export const loginSchema = z.object({
  username: z.string()
    .trim()
    .min(3, 'Username minimal 3 karakter')
    .max(50, 'Username maksimal 50 karakter')
    .regex(/^[a-zA-Z0-9._-]+$/, 'Username hanya boleh huruf, angka, titik, underscore, atau strip'),
  pin: z.string()
    .min(4, 'Password/PIN minimal 4 karakter')
    .max(64, 'Password/PIN maksimal 64 karakter'),
  rememberMe: z.boolean().optional().default(false),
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
