import { NextResponse } from 'next/server';
import { z } from 'zod';
import { db } from '@/lib/db';
import { requirePlatformAdmin } from '@/lib/auth/platform-admin';
import { getClientIp, getUserAgent, logAudit } from '@/lib/audit-logger';
import { DEFAULT_TENANT_ID, isValidUuid } from '@/lib/tenant';
import { evaluateTenantRetention, evaluateTenantSubscription } from '@/lib/saas/plans';

const MS_PER_DAY = 86_400_000;
const MIN_EXTEND_DAYS = 1;
const MAX_EXTEND_DAYS = 730;
const MIN_ADJUST_DAYS = -365;
const MAX_ADJUST_DAYS = 730;
const DEFAULT_TRIAL_DAYS = 14;
const MIN_GRACE_DAYS = 0;
const MAX_GRACE_DAYS = 30;
const MAX_BILLING_NOTE_LENGTH = 500;

const updateTenantSchema = z
  .object({
    plan_tier: z.enum(['starter', 'pro', 'enterprise']).optional(),
    status: z.enum(['active', 'trial', 'suspended', 'archived']).optional(),
    extend_days: z.number().int().min(MIN_EXTEND_DAYS).max(MAX_EXTEND_DAYS).optional(),
    adjust_days: z.number().int().min(MIN_ADJUST_DAYS).max(MAX_ADJUST_DAYS).optional(),
    subscription_ends_at: z.string().datetime({ offset: true }).nullable().optional(),
    trial_ends_at: z.string().datetime({ offset: true }).nullable().optional(),
    grace_days: z.number().int().min(MIN_GRACE_DAYS).max(MAX_GRACE_DAYS).optional(),
    billing_note: z.string().max(MAX_BILLING_NOTE_LENGTH).optional(),
  })
  .refine(data => Object.values(data).some(v => v !== undefined), {
    message: 'Minimal satu perubahan wajib dikirim.',
  });

const TENANT_DELETE_WARUNG_TABLES_ORDERED: readonly string[] = [
  'warung.sale_item_batch_allocations',
  'warung.sale_items',
  'warung.stock_opname_items',
  'warung.cashier_cash_movements',
  'warung.loyalty_stamp_ledger',
  'warung.loyalty_cashback_ledger',
  'warung.debt_ledger',
  'warung.consignment_ledger',
  'warung.stock_movements',
  'warung.product_price_history',
  'warung.product_pricing_tiers',
  'warung.product_conversion_map',
  'warung.product_batches',
  'warung.member_benefits',
  'warung.loyalty_programs',
  'warung.sales',
  'warung.cashier_sessions',
  'warung.discounts',
  'warung.customers',
  'warung.operational_expenses',
  'warung.owner_notifications',
  'warung.stock_opname_sessions',
  'warung.products',
];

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
              grace_days, billing_note, deleted_at, terms_accepted_at, terms_version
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

    const previousSnapshot = {
      status: String(existing.status),
      plan_tier: String(existing.plan_tier),
      trial_ends_at: toIsoOrNull(existing.trial_ends_at),
      subscription_ends_at: toIsoOrNull(existing.subscription_ends_at),
      grace_days: Number(existing.grace_days ?? 3),
    };

    const now = new Date();
    const isArchived = existing.status === 'archived';
    const isTransitioningOutOfArchived =
      input.status !== undefined && input.status !== 'archived';
    if (
      isArchived &&
      !isTransitioningOutOfArchived &&
      (input.extend_days !== undefined || input.adjust_days !== undefined)
    ) {
      await client.query('ROLLBACK');
      return NextResponse.json(
        {
          error: {
            code: 'archived_tenant_must_reactivate',
            message: 'Aktifkan tenant terlebih dahulu sebelum memperpanjang masa aktif.',
          },
        },
        { status: 409 }
      );
    }

    const nextPlanTier = input.plan_tier ?? String(existing.plan_tier);
    const nextGraceDays = input.grace_days ?? Number(existing.grace_days ?? 3);
    const nextBillingNote = input.billing_note !== undefined ? input.billing_note.trim() : String(existing.billing_note ?? '');

    let nextTrialEndsAt = toIsoOrNull(existing.trial_ends_at);
    let nextSubscriptionEndsAt = toIsoOrNull(existing.subscription_ends_at);
    const isTrialWithoutPaidSub =
      existing.status === 'trial' && existing.subscription_ends_at === null;

    if (input.trial_ends_at !== undefined) {
      nextTrialEndsAt = input.trial_ends_at;
    }

    if (input.subscription_ends_at !== undefined) {
      nextSubscriptionEndsAt = input.subscription_ends_at;
    } else if (isTrialWithoutPaidSub && input.trial_ends_at !== undefined) {
      nextSubscriptionEndsAt = null;
    } else if (input.adjust_days !== undefined && input.adjust_days !== 0) {
      if (isTrialWithoutPaidSub && input.adjust_days < 0) {
        const currentTrialMs = parseTimestampMs(existing.trial_ends_at) ?? now.getTime();
        nextTrialEndsAt = new Date(currentTrialMs + input.adjust_days * MS_PER_DAY).toISOString();
        nextSubscriptionEndsAt = null;
      } else {
        const currentExpiryMs =
          parseTimestampMs(existing.subscription_ends_at) ??
          parseTimestampMs(existing.trial_ends_at) ??
          now.getTime();
        const baseMs = input.adjust_days > 0 ? Math.max(now.getTime(), currentExpiryMs) : currentExpiryMs;
        nextSubscriptionEndsAt = new Date(baseMs + input.adjust_days * MS_PER_DAY).toISOString();
      }
    } else if (input.extend_days !== undefined) {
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
    } else if (
      (input.extend_days !== undefined || (input.adjust_days !== undefined && input.adjust_days > 0)) &&
      existing.status === 'trial'
    ) {
      nextStatus = 'active';
    }

    // Ensure moving back to 'trial' evaluates cleanly as trial (unless explicit subscription_ends_at was also passed)
    if (input.status === 'trial' && input.subscription_ends_at === undefined) {
      nextSubscriptionEndsAt = null;
      if (input.trial_ends_at === undefined) {
        const currentTrialMs = parseTimestampMs(existing.trial_ends_at) ?? 0;
        if (currentTrialMs <= now.getTime()) {
          nextTrialEndsAt = new Date(now.getTime() + DEFAULT_TRIAL_DAYS * MS_PER_DAY).toISOString();
        }
      }
    }

    let nextDeletedAt = toIsoOrNull(existing.deleted_at);
    if (nextStatus === 'archived') {
      nextDeletedAt = nextDeletedAt ?? now.toISOString();
    } else if (nextStatus === 'active' || nextStatus === 'trial') {
      nextDeletedAt = null;
    }

    const updatedRes = await client.query(
      `UPDATE core.tenants
       SET plan_tier = $1,
           status = $2,
           trial_ends_at = $3,
           subscription_ends_at = $4,
           grace_days = $5,
           billing_note = $6,
           deleted_at = $7,
           updated_at = now()
       WHERE id = $8
       RETURNING id, name, slug, status, plan_tier, trial_ends_at, subscription_ends_at,
                 grace_days, billing_note, deleted_at, terms_accepted_at, terms_version, updated_at`,
      [
        nextPlanTier,
        nextStatus,
        nextTrialEndsAt,
        nextSubscriptionEndsAt,
        nextGraceDays,
        nextBillingNote,
        nextDeletedAt,
        tenantId,
      ]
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
        before: previousSnapshot,
        after: {
          plan_tier: updated.plan_tier,
          status: updated.status,
          trial_ends_at: toIsoOrNull(updated.trial_ends_at),
          subscription_ends_at: toIsoOrNull(updated.subscription_ends_at),
          grace_days: updated.grace_days,
        },
        extend_days: input.extend_days ?? null,
        adjust_days: input.adjust_days ?? null,
        revoked_sessions: revokedSessions,
      },
    });

    return NextResponse.json(
      {
        ok: true,
        previous_snapshot: previousSnapshot,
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
          deleted_at: toIsoOrNull(updated.deleted_at),
          retention: evaluateTenantRetention(
            String(updated.status),
            updated.deleted_at as string | Date | null,
            now
          ),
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

/**
 * Permanently deletes a non-default SaaS tenant and all scoped operational data,
 * cleaning up orphaned single-tenant user accounts while preserving anonymized audit logs.
 */
export async function DELETE(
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

  if (tenantId === DEFAULT_TENANT_ID) {
    return NextResponse.json(
      { error: { code: 'cannot_delete_default_tenant', message: 'Tenant default sistem tidak dapat dihapus.' } },
      { status: 400 }
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return NextResponse.json(
      { error: { code: 'invalid_json', message: 'Body konfirmasi harus berupa JSON valid.' } },
      { status: 400 }
    );
  }
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return NextResponse.json(
      { error: { code: 'invalid_json', message: 'Body konfirmasi harus berupa objek JSON valid.' } },
      { status: 400 }
    );
  }
  const body = rawBody as { confirmSlug?: unknown };
  const confirmSlug = typeof body.confirmSlug === 'string' ? body.confirmSlug.trim() : '';

  const client = await db.connect();
  let inTx = false;
  try {
    await client.query('BEGIN');
    inTx = true;

    const existingRes = await client.query<{
      id: string;
      name: string;
      slug: string;
      status: string;
      deleted_at: string | Date | null;
    }>(
      'SELECT id, name, slug, status, deleted_at FROM core.tenants WHERE id = $1 FOR UPDATE',
      [tenantId]
    );
    const existing = existingRes.rows[0];
    if (!existing) {
      await client.query('ROLLBACK');
      inTx = false;
      return NextResponse.json(
        { error: { code: 'tenant_not_found', message: 'Tenant tidak ditemukan.' } },
        { status: 404 }
      );
    }

    if (existing.status !== 'archived') {
      await client.query('ROLLBACK');
      inTx = false;
      return NextResponse.json(
        {
          error: {
            code: 'tenant_must_be_archived',
            message:
              'Arsipkan toko terlebih dahulu dan tunggu masa retensi backup 60 hari sebelum menghapus permanen.',
          },
        },
        { status: 409 }
      );
    }

    const retention = evaluateTenantRetention(existing.status, existing.deleted_at, new Date());
    if (!retention.can_permanent_delete) {
      await client.query('ROLLBACK');
      inTx = false;
      return NextResponse.json(
        {
          error: {
            code: 'retention_period_active',
            message: `Data toko masih dalam masa backup wajib ${retention.retention_days} hari (${retention.days_remaining} hari tersisa). Belum dapat dihapus permanen.`,
            details: retention,
          },
        },
        { status: 409 }
      );
    }

    if (!confirmSlug || confirmSlug !== existing.slug) {
      await client.query('ROLLBACK');
      inTx = false;
      return NextResponse.json(
        {
          error: {
            code: 'confirmation_mismatch',
            message: `Ketik slug "${existing.slug}" secara persis untuk menghapus toko secara permanen.`,
          },
        },
        { status: 400 }
      );
    }

    const memberUsersRes = await client.query<{ user_id: string }>(
      'SELECT DISTINCT user_id FROM core.tenant_memberships WHERE tenant_id = $1',
      [tenantId]
    );
    const candidateUserIds = memberUsersRes.rows.map(r => r.user_id);

    for (const table of TENANT_DELETE_WARUNG_TABLES_ORDERED) {
      await client.query(`DELETE FROM ${table} WHERE tenant_id = $1`, [tenantId]);
    }

    await client.query('DELETE FROM core.desktop_auth_grants WHERE tenant_id = $1', [tenantId]);
    await client.query('DELETE FROM core.password_reset_tokens WHERE tenant_id = $1', [tenantId]);
    await client.query('DELETE FROM core.sessions WHERE tenant_id = $1', [tenantId]);
    await client.query('DELETE FROM core.tenant_memberships WHERE tenant_id = $1', [tenantId]);
    await client.query('DELETE FROM core.outlets WHERE tenant_id = $1', [tenantId]);
    await client.query('UPDATE core.audit_logs SET tenant_id = NULL WHERE tenant_id = $1', [tenantId]);
    await client.query('DELETE FROM core.tenants WHERE id = $1', [tenantId]);

    let deletedUsers = 0;
    if (candidateUserIds.length > 0) {
      // Exclude users still referenced by NOT NULL foreign keys so cleanup never aborts the tx
      const orphansRes = await client.query<{ id: string }>(
        `SELECT u.id
         FROM core.users u
         WHERE u.id = ANY($1::uuid[])
           AND NOT EXISTS (
             SELECT 1 FROM core.tenant_memberships m WHERE m.user_id = u.id
           )
           AND NOT EXISTS (
             SELECT 1 FROM warung.sales s WHERE s.cashier_id = u.id
           )
           AND NOT EXISTS (
             SELECT 1 FROM warung.cashier_sessions cs WHERE cs.cashier_id = u.id
           )
           AND NOT EXISTS (
             SELECT 1 FROM agent.transactions at WHERE at.operator_id = u.id
           )
           AND NOT EXISTS (
             SELECT 1 FROM core.sessions sess WHERE sess.user_id = u.id
           )`,
        [candidateUserIds]
      );
      const orphanIds = orphansRes.rows.map(r => r.id);
      if (orphanIds.length > 0) {
        await client.query('UPDATE core.audit_logs SET user_id = NULL WHERE user_id = ANY($1::uuid[])', [orphanIds]);
        await client.query('UPDATE warung.stock_movements SET created_by = NULL WHERE created_by = ANY($1::uuid[])', [orphanIds]);
        await client.query('UPDATE warung.debt_ledger SET created_by = NULL WHERE created_by = ANY($1::uuid[])', [orphanIds]);
        await client.query('UPDATE agent.daily_closing SET closed_by = NULL WHERE closed_by = ANY($1::uuid[])', [orphanIds]);
        const delUsers = await client.query('DELETE FROM core.users WHERE id = ANY($1::uuid[])', [orphanIds]);
        deletedUsers = delUsers.rowCount ?? 0;
      }
    }

    await client.query('COMMIT');
    inTx = false;

    void logAudit({
      tenant_id: null,
      action: 'platform_tenant_permanent_delete',
      resource_type: 'tenant',
      resource_id: tenantId,
      ip_address: getClientIp(req),
      user_agent: getUserAgent(req),
      status: 'success',
      metadata: {
        actor: 'platform_admin',
        deleted_name: existing.name,
        deleted_slug: existing.slug,
        previous_status: existing.status,
        deleted_orphan_users: deletedUsers,
      },
    });

    return NextResponse.json(
      {
        ok: true,
        deleted_tenant_id: tenantId,
        deleted_name: existing.name,
        deleted_slug: existing.slug,
        deleted_users: deletedUsers,
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err) {
    if (inTx) await client.query('ROLLBACK').catch(() => {});
    console.error('Platform delete tenant error:', err instanceof Error ? err.message : err);
    return NextResponse.json(
      { error: { code: 'db_error', message: 'Gagal menghapus tenant secara permanen.' } },
      { status: 500 }
    );
  } finally {
    client.release();
  }
}
