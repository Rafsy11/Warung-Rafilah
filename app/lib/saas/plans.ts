/**
 * Canonical SaaS plan catalog, quota limits, terms version, and subscription lifecycle evaluator.
 */

export type PlanTier = 'starter' | 'pro' | 'enterprise';

export type SubscriptionState =
  | 'active'
  | 'trial'
  | 'grace'
  | 'expired'
  | 'suspended'
  | 'archived';

export interface PlanLimitDefinition {
  label: string;
  maxOutlets: number;
  maxStaff: number;
  priceMonthlyIdr: number;
}

export const PLAN_LIMITS: Record<PlanTier, PlanLimitDefinition> = {
  starter: {
    label: 'Starter',
    maxOutlets: 1,
    maxStaff: 3,
    priceMonthlyIdr: 99_000,
  },
  pro: {
    label: 'Pro',
    maxOutlets: 3,
    maxStaff: 15,
    priceMonthlyIdr: 199_000,
  },
  enterprise: {
    label: 'Enterprise',
    maxOutlets: 25,
    maxStaff: 100,
    priceMonthlyIdr: 499_000,
  },
};

export const CURRENT_TERMS_VERSION = '2026-12-v2';
export const DEFAULT_GRACE_DAYS = 3;
export const TENANT_BACKUP_RETENTION_DAYS = 60;

const MS_PER_DAY = 86_400_000;
const MAX_GRACE_DAYS = 30;

export interface TenantRetentionSummary {
  is_archived: boolean;
  archived_at: string | null;
  retention_days: number;
  retention_ends_at: string | null;
  days_remaining: number;
  can_permanent_delete: boolean;
}

/**
 * Evaluates whether a tenant has completed its mandatory 60-day backup retention window
 * after archival before permanent deletion is allowed.
 *
 * @param status - Current `core.tenants.status`.
 * @param deletedAt - Timestamp when tenant was archived (`core.tenants.deleted_at`).
 * @param now - Optional reference timestamp for deterministic tests.
 * @returns Retention status including exact expiry and remaining days.
 */
export function evaluateTenantRetention(
  status: string | null | undefined,
  deletedAt: string | Date | null | undefined,
  now: Date = new Date()
): TenantRetentionSummary {
  const isArchived = status === 'archived';
  const parsedDeletedAt = parseTimestamp(deletedAt);
  if (!isArchived || !parsedDeletedAt) {
    return {
      is_archived: isArchived,
      archived_at: parsedDeletedAt ? parsedDeletedAt.toISOString() : null,
      retention_days: TENANT_BACKUP_RETENTION_DAYS,
      retention_ends_at: null,
      days_remaining: TENANT_BACKUP_RETENTION_DAYS,
      can_permanent_delete: false,
    };
  }

  const retentionEndsMs = parsedDeletedAt.getTime() + TENANT_BACKUP_RETENTION_DAYS * MS_PER_DAY;
  const remainingMs = retentionEndsMs - now.getTime();
  const canDelete = remainingMs <= 0;
  return {
    is_archived: true,
    archived_at: parsedDeletedAt.toISOString(),
    retention_days: TENANT_BACKUP_RETENTION_DAYS,
    retention_ends_at: new Date(retentionEndsMs).toISOString(),
    days_remaining: canDelete ? 0 : Math.ceil(remainingMs / MS_PER_DAY),
    can_permanent_delete: canDelete,
  };
}

function normalizePlanTier(tier: string | null | undefined): PlanTier {
  if (tier === 'pro' || tier === 'enterprise' || tier === 'starter') {
    return tier;
  }
  return 'starter';
}

function parseTimestamp(value: string | Date | null | undefined): Date | null {
  if (!value) return null;
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function normalizeGraceDays(raw: number | null | undefined): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return DEFAULT_GRACE_DAYS;
  }
  return Math.min(MAX_GRACE_DAYS, Math.max(0, Math.floor(raw)));
}

/**
 * Resolves quota and pricing metadata for a given plan tier, falling back to `starter`.
 *
 * @param tier - Raw `core.tenants.plan_tier` value.
 * @returns Plan limit definition including label, outlet cap, staff cap, and monthly IDR price.
 * @example
 * const limits = getPlanLimits('pro');
 * // { label: 'Pro', maxOutlets: 3, maxStaff: 15, priceMonthlyIdr: 199000 }
 */
export function getPlanLimits(tier: string | null | undefined): PlanLimitDefinition {
  return PLAN_LIMITS[normalizePlanTier(tier)];
}

export interface TenantSubscriptionSummary {
  plan_tier: PlanTier;
  plan_label: string;
  state: SubscriptionState;
  access_allowed: boolean;
  days_remaining: number | null;
  expires_at: string | null;
  grace_ends_at: string | null;
  limits: {
    max_outlets: number;
    max_staff: number;
  };
}

export interface EvaluateTenantSubscriptionInput {
  status?: string | null;
  plan_tier?: string | null;
  trial_ends_at?: string | Date | null;
  subscription_ends_at?: string | Date | null;
  grace_days?: number | null;
}

/**
 * Evaluates a tenant's commercial subscription state, access eligibility, and effective quota limits.
 *
 * @param input - Tenant lifecycle columns from `core.tenants`.
 * @param now - Optional reference timestamp for deterministic testing.
 * @returns Normalized subscription summary suitable for API responses and access gating.
 * @example
 * const summary = evaluateTenantSubscription({
 *   status: 'trial',
 *   plan_tier: 'starter',
 *   trial_ends_at: '2026-12-31T00:00:00Z',
 *   grace_days: 3,
 * });
 */
export function evaluateTenantSubscription(
  input: EvaluateTenantSubscriptionInput,
  now: Date = new Date()
): TenantSubscriptionSummary {
  const planTier = normalizePlanTier(input.plan_tier);
  const planDef = PLAN_LIMITS[planTier];
  const status = input.status ?? 'active';
  const graceDays = normalizeGraceDays(input.grace_days);

  const subEndsAt = parseTimestamp(input.subscription_ends_at);
  const trialEndsAt = parseTimestamp(input.trial_ends_at);
  const expiresAt = subEndsAt ?? trialEndsAt;
  const graceEndsAt = expiresAt ? new Date(expiresAt.getTime() + graceDays * MS_PER_DAY) : null;

  const base = {
    plan_tier: planTier,
    plan_label: planDef.label,
    expires_at: expiresAt ? expiresAt.toISOString() : null,
    grace_ends_at: graceEndsAt ? graceEndsAt.toISOString() : null,
    limits: {
      max_outlets: planDef.maxOutlets,
      max_staff: planDef.maxStaff,
    },
  };

  if (status === 'suspended' || status === 'archived') {
    return {
      ...base,
      state: status,
      access_allowed: false,
      days_remaining: 0,
    };
  }

  if (!expiresAt || !graceEndsAt) {
    return {
      ...base,
      state: status === 'trial' ? 'trial' : 'active',
      access_allowed: true,
      days_remaining: null,
    };
  }

  const nowMs = now.getTime();
  const expiresMs = expiresAt.getTime();
  const graceEndsMs = graceEndsAt.getTime();

  if (nowMs <= expiresMs) {
    return {
      ...base,
      state: status === 'trial' && !subEndsAt ? 'trial' : 'active',
      access_allowed: true,
      days_remaining: Math.max(0, Math.ceil((expiresMs - nowMs) / MS_PER_DAY)),
    };
  }

  if (nowMs <= graceEndsMs) {
    return {
      ...base,
      state: 'grace',
      access_allowed: true,
      days_remaining: 0,
    };
  }

  return {
    ...base,
    state: 'expired',
    access_allowed: false,
    days_remaining: 0,
  };
}
