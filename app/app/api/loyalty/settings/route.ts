import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAuth, requireRole } from '@/lib/rbac';
import { enforceRateLimit } from '@/lib/rate-limiter';
import { withTenantRead, withTenantTransaction } from '@/lib/transaction';
import { apiError, schemaNotReadyResponse } from '@/lib/api/response';
import { DEFAULT_LOYALTY_PROGRAM, type LoyaltyProgramConfig } from '@/lib/loyalty/whatsapp-receipt';
import { logAudit, getClientIp, getUserAgent } from '@/lib/audit-logger';

const updateLoyaltyProgramSchema = z.object({
  enabled: z.boolean().optional(),
  program_name: z.string().trim().min(2, 'Nama program minimal 2 karakter.').max(80).optional(),
  stamps_target: z.number().int().min(2, 'Target stempel minimal 2.').max(50, 'Target stempel maksimal 50.').optional(),
  min_spend_per_stamp: z.number().finite().min(0, 'Minimal belanja tidak boleh negatif.').max(100_000_000).optional(),
  reward_discount_amount: z.number().finite().positive('Potongan hadiah harus lebih dari 0.').max(100_000_000).optional(),
  earn_on_redemption: z.boolean().optional(),
});

function rowToProgram(row?: Record<string, unknown> | null): LoyaltyProgramConfig {
  if (!row) return { ...DEFAULT_LOYALTY_PROGRAM };
  return {
    enabled: Boolean(row.enabled),
    program_name: typeof row.program_name === 'string' && row.program_name.trim()
      ? row.program_name
      : DEFAULT_LOYALTY_PROGRAM.program_name,
    stamps_target: Number(row.stamps_target ?? DEFAULT_LOYALTY_PROGRAM.stamps_target),
    min_spend_per_stamp: Number(row.min_spend_per_stamp ?? DEFAULT_LOYALTY_PROGRAM.min_spend_per_stamp),
    reward_discount_amount: Number(row.reward_discount_amount ?? DEFAULT_LOYALTY_PROGRAM.reward_discount_amount),
    earn_on_redemption: Boolean(row.earn_on_redemption),
  };
}

/**
 * GET /api/loyalty/settings
 * Returns the active tenant's Loyalty Stamp program configuration.
 */
export async function GET(req: NextRequest) {
  const { errorResponse, tenantContext } = requireAuth(req);
  if (errorResponse) return errorResponse;

  const forbidden = requireRole(req, ['owner', 'cashier']);
  if (forbidden) return forbidden;

  try {
    const program = await withTenantRead(tenantContext, async client => {
      const res = await client.query(
        `SELECT enabled, program_name, stamps_target, min_spend_per_stamp, reward_discount_amount, earn_on_redemption
         FROM warung.loyalty_programs
         LIMIT 1`
      );
      return rowToProgram(res.rows[0]);
    });

    return NextResponse.json({ program });
  } catch (err) {
    const schemaErr = schemaNotReadyResponse(err);
    if (schemaErr) return schemaErr;
    console.error('GET /api/loyalty/settings error:', err);
    return apiError('internal_error', 'Gagal memuat pengaturan program stempel.', 500);
  }
}

/**
 * PATCH /api/loyalty/settings
 * Upserts the tenant's Loyalty Stamp program configuration (owner-only).
 */
export async function PATCH(req: NextRequest) {
  const { errorResponse, userId, tenantContext } = requireAuth(req);
  if (errorResponse) return errorResponse;

  const forbidden = requireRole(req, ['owner']);
  if (forbidden) return forbidden;

  const rateLimited = enforceRateLimit(req, 'API_WRITE', '/api/loyalty/settings');
  if (rateLimited) return rateLimited;

  try {
    const body = await req.json();
    const parsed = updateLoyaltyProgramSchema.safeParse(body);
    if (!parsed.success) {
      return apiError('validation_error', parsed.error.issues[0]?.message || 'Pengaturan program stempel tidak valid.', 400);
    }

    const program = await withTenantTransaction(tenantContext, async client => {
      const curRes = await client.query(
        `SELECT enabled, program_name, stamps_target, min_spend_per_stamp, reward_discount_amount, earn_on_redemption
         FROM warung.loyalty_programs
         LIMIT 1`
      );
      const current = rowToProgram(curRes.rows[0]);
      const next: LoyaltyProgramConfig = {
        enabled: parsed.data.enabled ?? current.enabled,
        program_name: parsed.data.program_name ?? current.program_name,
        stamps_target: parsed.data.stamps_target ?? current.stamps_target,
        min_spend_per_stamp: parsed.data.min_spend_per_stamp ?? current.min_spend_per_stamp,
        reward_discount_amount: parsed.data.reward_discount_amount ?? current.reward_discount_amount,
        earn_on_redemption: parsed.data.earn_on_redemption ?? current.earn_on_redemption,
      };

      const saved = await client.query(
        `INSERT INTO warung.loyalty_programs
           (tenant_id, enabled, program_name, stamps_target, min_spend_per_stamp, reward_discount_amount, earn_on_redemption)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (tenant_id) DO UPDATE SET
           enabled = EXCLUDED.enabled,
           program_name = EXCLUDED.program_name,
           stamps_target = EXCLUDED.stamps_target,
           min_spend_per_stamp = EXCLUDED.min_spend_per_stamp,
           reward_discount_amount = EXCLUDED.reward_discount_amount,
           earn_on_redemption = EXCLUDED.earn_on_redemption,
           updated_at = now()
         RETURNING enabled, program_name, stamps_target, min_spend_per_stamp, reward_discount_amount, earn_on_redemption`,
        [
          tenantContext.tenantId,
          next.enabled,
          next.program_name,
          next.stamps_target,
          next.min_spend_per_stamp,
          next.reward_discount_amount,
          next.earn_on_redemption,
        ]
      );
      return rowToProgram(saved.rows[0]);
    });

    void logAudit({
      tenant_id: tenantContext.tenantId,
      user_id: userId,
      action: 'loyalty_program_update',
      resource_type: 'loyalty_program',
      resource_id: tenantContext.tenantId,
      ip_address: getClientIp(req),
      user_agent: getUserAgent(req),
      status: 'success',
      metadata: { ...program },
    });

    return NextResponse.json({ program });
  } catch (err) {
    const schemaErr = schemaNotReadyResponse(err);
    if (schemaErr) return schemaErr;
    console.error('PATCH /api/loyalty/settings error:', err);
    return apiError('internal_error', 'Gagal menyimpan pengaturan program stempel.', 500);
  }
}
