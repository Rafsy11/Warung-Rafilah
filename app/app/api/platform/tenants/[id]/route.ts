import { NextResponse } from 'next/server';
import { z } from 'zod';
import { db } from '@/lib/db';
import { requirePlatformAdmin } from '@/lib/auth/platform-admin';
import { getClientIp, getUserAgent, logAudit } from '@/lib/audit-logger';
import { isValidUuid } from '@/lib/tenant';
import { evaluateTenantSubscription } from '@/lib/saas/plans';

const MS_PER_DAY = 86_400_000;
const MIN_EXTEND_DAYS = 1;
const MAX_EXTEND_DAYS = 730;
const MIN_GRACE_DAYS = 0;
const MAX_GRACE_DAYS = 30;
const MAX_BILLING_NOTE_LENGTH = 500;

const updateTenantSchema = z
  .object({
    plan_tier: z.enum(['starter', 'pro', 'enterprise']).optional(),
    status: z.enum(['active', 'trial', 'suspended', 'archived']).optional(),
    extend_days: z.number().int().min(MIN_EXTEND_DAYS).max(MAX_EXTEND_DAYS).optional(),
    grace_days: z.number().int().min(MIN_GRACE_DAYS).max(MAX_GRACE_DAYS).optional(),
    billing_note: z.string().max(MAX_BILLING_NOTE_LENGTH).optional(),
  })
  .refine(data => Object.values(data).some(v => v !== undefined), {
    message: 'Minimal satu perubahan wajib dikirim.',
  });

function parseTimestampMs(value: string | Date | null | undefined): number | null {
  if (!value) return null;
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.getTime();
}

function toIsoOrNull(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const denied = requirePlatformAdmin(req);
  if (denied) return denied;

  const { id } = await context.params;
  if (!isValidUuid(id)) {
    return NextResponse.json(
      { error: { code: 'invalid_tenant_id', message: 'Format tenant ID tidak valid.' } },
      { status: 400 }
    );
  }
  const tenantId = id.toLowerCase();

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { error: { code: 'invalid_json', message: 'Body permintaan harus berupa JSON valid.' } },
      { status: 400 }
    );
  }

  const parsed = updateTenantSchema.safeParse(body);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0]?.message || 'Payload pembaruan tidak valid.';
    return NextResponse.json(
      { error: { code: 'validation_error', message: firstIssue } },
      { status: 400 }
    );
  }

  const input = parsed.data;
  const client = await db.connect();

  try {
    await client.query('BEGIN');

    const existingRes = await client.query(
      `SELECT id, name, slug, status, plan_tier, trial_ends_at, subscription_ends_at,
              grace_days, billing_note, terms_accepted_at, terms_version
       FROM core.tenants
       WHERE id = $1
       FOR UPDATE`,
      [tenantId]
    );

    const existing = existingRes.rows[0];
    if (!existing) {
      await client.query('ROLLBACK');
      return NextResponse.json(
        { error: { code: 'tenant_not_found', message: 'Tenant tidak ditemukan.' } },
        { status: 404 }
      );
    }

    const now = new Date();
    const nextPlanTier = input.plan_tier ?? String(existing.plan_tier);
    const nextGraceDays = input.grace_days ?? Number(existing.grace_days ?? 3);
    const nextBillingNote = input.billing_note !== undefined ? input.billing_note.trim() : String(existing.billing_note ?? '');

    let nextSubscriptionEndsAt = toIsoOrNull(existing.subscription_ends_at);
    if (input.extend_days !== undefined) {
      const currentExpiryMs =
        parseTimestampMs(existing.subscription_ends_at) ??
        parseTimestampMs(existing.trial_ends_at) ??
        0;
      const anchorMs = Math.max(now.getTime(), currentExpiryMs);
      nextSubscriptionEndsAt = new Date(anchorMs + input.extend_days * MS_PER_DAY).toISOString();
    }

    let nextStatus = String(existing.status);
    if (input.status !== undefined) {
      nextStatus = input.status;
    } else if (input.extend_days !== undefined && existing.status === 'trial') {
      nextStatus = 'active';
    }

    const updatedRes = await client.query(
      `UPDATE core.tenants
       SET plan_tier = $1,
           status = $2,
           subscription_ends_at = $3,
           grace_days = $4,
           billing_note = $5,
           updated_at = now()
       WHERE id = $6
       RETURNING id, name, slug, status, plan_tier, trial_ends_at, subscription_ends_at,
                 grace_days, billing_note, terms_accepted_at, terms_version, updated_at`,
      [nextPlanTier, nextStatus, nextSubscriptionEndsAt, nextGraceDays, nextBillingNote, tenantId]
    );
    const updated = updatedRes.rows[0];

    let revokedSessions = 0;
    if (nextStatus === 'suspended' || nextStatus === 'archived') {
      const revokeRes = await client.query(
        `DELETE FROM core.sessions
         WHERE tenant_id = $1
            OR user_id IN (
              SELECT user_id FROM core.tenant_memberships WHERE tenant_id = $1
            )`,
        [tenantId]
      );
      revokedSessions = revokeRes.rowCount ?? 0;
    }

    await client.query('COMMIT');

    const subscription = evaluateTenantSubscription(
      {
        status: String(updated.status),
        plan_tier: String(updated.plan_tier),
        trial_ends_at: updated.trial_ends_at as string | Date | null,
        subscription_ends_at: updated.subscription_ends_at as string | Date | null,
        grace_days: updated.grace_days as number | null,
      },
      now
    );

    await logAudit({
      tenant_id: tenantId,
      action: 'platform_tenant_update',
      resource_type: 'tenant',
      resource_id: tenantId,
      ip_address: getClientIp(req),
      user_agent: getUserAgent(req),
      status: 'success',
      metadata: {
        actor: 'platform_admin',
        before: {
          plan_tier: existing.plan_tier,
          status: existing.status,
          subscription_ends_at: toIsoOrNull(existing.subscription_ends_at),
          grace_days: existing.grace_days,
        },
        after: {
          plan_tier: updated.plan_tier,
          status: updated.status,
          subscription_ends_at: toIsoOrNull(updated.subscription_ends_at),
          grace_days: updated.grace_days,
        },
        extend_days: input.extend_days ?? null,
        revoked_sessions: revokedSessions,
      },
    });

    return NextResponse.json(
      {
        ok: true,
        tenant: {
          id: String(updated.id),
          name: String(updated.name),
          slug: String(updated.slug),
          status: String(updated.status),
          plan_tier: subscription.plan_tier,
          trial_ends_at: toIsoOrNull(updated.trial_ends_at),
          subscription_ends_at: toIsoOrNull(updated.subscription_ends_at),
          grace_days: Number(updated.grace_days ?? 3),
          billing_note: String(updated.billing_note ?? ''),
          terms_accepted_at: toIsoOrNull(updated.terms_accepted_at),
          terms_version: updated.terms_version ? String(updated.terms_version) : null,
          updated_at: toIsoOrNull(updated.updated_at),
          subscription,
        },
        revoked_sessions: revokedSessions,
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('Platform update tenant error:', err instanceof Error ? err.message : err);
    return NextResponse.json(
      { error: { code: 'db_error', message: 'Gagal memperbarui data tenant.' } },
      { status: 500 }
    );
  } finally {
    client.release();
  }
}
