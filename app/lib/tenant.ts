import { NextResponse } from 'next/server';

export const DEFAULT_TENANT_ID = '00000000-0000-4000-8000-000000000001';
export const DEFAULT_OUTLET_ID = '00000000-0000-4000-8000-000000000002';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface TenantContext {
  tenantId: string;
  outletId: string;
}

export type TenantContextResolution =
  | { ok: true; context: TenantContext }
  | { ok: false; errorResponse: NextResponse };

/**
 * Validates whether a string is a canonical UUID.
 *
 * @param value - Candidate identifier.
 * @returns True if value matches standard 36-character UUID syntax.
 * @example
 * isValidUuid('00000000-0000-4000-8000-000000000001') // true
 */
export function isValidUuid(value: string | null | undefined): value is string {
  return typeof value === 'string' && UUID_REGEX.test(value.trim());
}

/**
 * Resolves the trusted tenant & outlet context injected by `proxy.ts`.
 * Rejects malformed UUID headers immediately; falls back to the single-store default
 * only when headers are absent and `REQUIRE_EXPLICIT_TENANT_HEADER` is not enabled.
 *
 * @param req - Incoming HTTP request.
 * @returns Resolved TenantContext or a 401 NextResponse error.
 * @example
 * const resolved = resolveTenantContext(req);
 * if (!resolved.ok) return resolved.errorResponse;
 */
export function resolveTenantContext(req: Request): TenantContextResolution {
  const rawTenantId = req.headers.get('x-tenant-id')?.trim();
  const rawOutletId = req.headers.get('x-outlet-id')?.trim();

  if (rawTenantId && !isValidUuid(rawTenantId)) {
    return {
      ok: false,
      errorResponse: NextResponse.json(
        { error: { code: 'invalid_tenant_context', message: 'Konteks tenant tidak valid.' } },
        { status: 401 }
      ),
    };
  }

  if (rawOutletId && !isValidUuid(rawOutletId)) {
    return {
      ok: false,
      errorResponse: NextResponse.json(
        { error: { code: 'invalid_tenant_context', message: 'Konteks outlet tidak valid.' } },
        { status: 401 }
      ),
    };
  }

  if (!rawTenantId) {
    if (
      process.env.REQUIRE_EXPLICIT_TENANT_HEADER === 'true' ||
      process.env.NODE_ENV === 'production'
    ) {
      return {
        ok: false,
        errorResponse: NextResponse.json(
          { error: { code: 'missing_tenant_context', message: 'Sesi tenant tidak ditemukan. Silakan login ulang.' } },
          { status: 401 }
        ),
      };
    }
    return {
      ok: true,
      context: {
        tenantId: DEFAULT_TENANT_ID,
        outletId: rawOutletId ? rawOutletId.toLowerCase() : DEFAULT_OUTLET_ID,
      },
    };
  }

  const tenantId = rawTenantId.toLowerCase();
  if (!rawOutletId) {
    if (tenantId === DEFAULT_TENANT_ID) {
      return { ok: true, context: { tenantId, outletId: DEFAULT_OUTLET_ID } };
    }
    return {
      ok: false,
      errorResponse: NextResponse.json(
        { error: { code: 'missing_outlet_context', message: 'Konteks outlet tidak ditemukan.' } },
        { status: 401 }
      ),
    };
  }

  return {
    ok: true,
    context: {
      tenantId,
      outletId: rawOutletId.toLowerCase(),
    },
  };
}
