import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requirePlatformAdmin } from '@/lib/auth/platform-admin';
import {
  PLAN_LIMITS,
  evaluateTenantRetention,
  evaluateTenantSubscription,
  type PlanTier,
  type TenantRetentionSummary,
  type TenantSubscriptionSummary,
} from '@/lib/saas/plans';

const MAX_SEARCH_LENGTH = 120;
const VALID_STATUS_FILTERS = new Set(['all', 'active', 'trial', 'grace', 'expired', 'suspended', 'archived']);

interface RawTenantRow {
  id: string;
  name: string;
  slug: string;
  status: string;
  plan_tier: string;
  trial_ends_at: string | Date | null;
  subscription_ends_at: string | Date | null;
  grace_days: number | null;
  billing_note: string | null;
  terms_accepted_at: string | Date | null;
  terms_version: string | null;
  created_at: string | Date;
  deleted_at: string | Date | null;
  owner_name: string | null;
  owner_email: string | null;
  owner_username: string | null;
  outlet_count: number | string;
  staff_count: number | string;
}

interface EnrichedTenantRow {
  id: string;
  name: string;
  slug: string;
  status: string;
  plan_tier: PlanTier;
  trial_ends_at: string | null;
  subscription_ends_at: string | null;
  grace_days: number;
  billing_note: string;
  terms_accepted_at: string | null;
  terms_version: string | null;
  created_at: string;
  deleted_at: string | null;
  retention: TenantRetentionSummary;
  owner_name: string | null;
  owner_email: string | null;
  owner_username: string | null;
  outlet_count: number;
  staff_count: number;
  subscription: TenantSubscriptionSummary;
}

function toIsoOrNull(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

export async function GET(req: Request) {
  const denied = requirePlatformAdmin(req);
  if (denied) return denied;

  const url = new URL(req.url);
  const rawSearch = (url.searchParams.get('search') ?? '').trim().slice(0, MAX_SEARCH_LENGTH).toLowerCase();
  const rawStatus = (url.searchParams.get('status') ?? 'all').trim().toLowerCase();
  const statusFilter = VALID_STATUS_FILTERS.has(rawStatus) ? rawStatus : 'all';

  try {
    const result = await db.query(
      `SELECT
         t.id,
         t.name,
         t.slug,
         t.status,
         t.plan_tier,
         t.trial_ends_at,
         t.subscription_ends_at,
         t.grace_days,
         t.billing_note,
         t.terms_accepted_at,
         t.terms_version,
         t.created_at,
         t.deleted_at,
         owner_info.full_name AS owner_name,
         owner_info.email AS owner_email,
         owner_info.username AS owner_username,
         (
           SELECT COUNT(*)::int
           FROM core.outlets o
           WHERE o.tenant_id = t.id AND o.is_active = true
         ) AS outlet_count,
         (
           SELECT COUNT(*)::int
           FROM core.tenant_memberships m
           WHERE m.tenant_id = t.id AND m.is_active = true
         ) AS staff_count
       FROM core.tenants t
       LEFT JOIN LATERAL (
         SELECT u.full_name, u.email, u.username
         FROM core.tenant_memberships om
         JOIN core.users u ON u.id = om.user_id
         WHERE om.tenant_id = t.id
           AND om.role = 'owner'
           AND om.is_active = true
           AND u.is_active = true
         ORDER BY om.created_at ASC
         LIMIT 1
       ) owner_info ON true
       ORDER BY t.created_at DESC`
    );

    const now = new Date();
    const allTenants: EnrichedTenantRow[] = (result.rows as RawTenantRow[]).map(row => {
      const subscription = evaluateTenantSubscription(
        {
          status: row.status,
          plan_tier: row.plan_tier,
          trial_ends_at: row.trial_ends_at,
          subscription_ends_at: row.subscription_ends_at,
          grace_days: row.grace_days,
        },
        now
      );

      return {
        id: String(row.id),
        name: String(row.name),
        slug: String(row.slug),
        status: String(row.status),
        plan_tier: subscription.plan_tier,
        trial_ends_at: toIsoOrNull(row.trial_ends_at),
        subscription_ends_at: toIsoOrNull(row.subscription_ends_at),
        grace_days: typeof row.grace_days === 'number' ? row.grace_days : 3,
        billing_note: String(row.billing_note ?? ''),
        terms_accepted_at: toIsoOrNull(row.terms_accepted_at),
        terms_version: row.terms_version ? String(row.terms_version) : null,
        created_at: toIsoOrNull(row.created_at) ?? now.toISOString(),
        deleted_at: toIsoOrNull(row.deleted_at),
        retention: evaluateTenantRetention(row.status, row.deleted_at, now),
        owner_name: row.owner_name ? String(row.owner_name) : null,
        owner_email: row.owner_email ? String(row.owner_email) : null,
        owner_username: row.owner_username ? String(row.owner_username) : null,
        outlet_count: Number(row.outlet_count ?? 0),
        staff_count: Number(row.staff_count ?? 0),
        subscription,
      };
    });

    let activeCount = 0;
    let trialAndGraceCount = 0;
    let expiredOrSuspendedCount = 0;
    let estimatedMrrIdr = 0;

    for (const tenant of allTenants) {
      const state = tenant.subscription.state;
      if (state === 'active') {
        activeCount += 1;
        estimatedMrrIdr += PLAN_LIMITS[tenant.subscription.plan_tier].priceMonthlyIdr;
      } else if (state === 'trial' || state === 'grace') {
        trialAndGraceCount += 1;
      } else {
        expiredOrSuspendedCount += 1;
      }
    }

    const filteredTenants = allTenants.filter(tenant => {
      if (statusFilter !== 'all' && tenant.subscription.state !== statusFilter) {
        return false;
      }
      if (!rawSearch) return true;
      const haystacks = [
        tenant.name,
        tenant.slug,
        tenant.owner_name ?? '',
        tenant.owner_email ?? '',
        tenant.owner_username ?? '',
        tenant.billing_note,
      ];
      return haystacks.some(value => value.toLowerCase().includes(rawSearch));
    });

    return NextResponse.json(
      {
        tenants: filteredTenants,
        kpis: {
          total_tenants: allTenants.length,
          active_tenants: activeCount,
          trial_and_grace_tenants: trialAndGraceCount,
          expired_or_suspended_tenants: expiredOrSuspendedCount,
          estimated_mrr_idr: estimatedMrrIdr,
        },
        evaluated_at: now.toISOString(),
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err) {
    console.error('Platform list tenants error:', err instanceof Error ? err.message : err);
    return NextResponse.json(
      { error: { code: 'db_error', message: 'Gagal memuat daftar tenant.' } },
      { status: 500 }
    );
  }
}
