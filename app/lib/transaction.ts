import type { PoolClient, QueryResult, QueryResultRow } from 'pg';
import { db } from '@/lib/db';
import {
  DEFAULT_OUTLET_ID,
  DEFAULT_TENANT_ID,
  isValidUuid,
  type TenantContext,
} from '@/lib/tenant';

const TENANT_TX_LOCK_NAMESPACE = 824731;

export interface TenantTransactionOptions {
  /** Acquire a tenant-partitioned advisory xact lock before reads/writes. Defaults to `!readOnly`. */
  lock?: boolean;
  /** Begin a READ ONLY transaction (no advisory lock by default). */
  readOnly?: boolean;
  /** Override whether `SET LOCAL ROLE pos_app` is applied to enforce RLS even under superuser pools. */
  enforceRlsRole?: boolean;
}

function shouldEnforceRlsRole(override?: boolean): boolean {
  if (typeof override === 'boolean') return override;
  return process.env.PG_ENFORCE_RLS_ROLE !== 'false';
}

function normalizeTenantContext(ctx?: Partial<TenantContext>): TenantContext {
  const tenantId = ctx?.tenantId ?? DEFAULT_TENANT_ID;
  const outletId = ctx?.outletId ?? (tenantId === DEFAULT_TENANT_ID ? DEFAULT_OUTLET_ID : '');
  if (!isValidUuid(tenantId)) {
    throw new Error('Invalid tenantId supplied to database transaction');
  }
  if (outletId !== '' && !isValidUuid(outletId)) {
    throw new Error('Invalid outletId supplied to database transaction');
  }
  return { tenantId: tenantId.toLowerCase(), outletId: outletId.toLowerCase() };
}

/**
 * Applies transaction-local PostgreSQL tenant/outlet GUC variables, optional tenant-partitioned
 * advisory lock, and non-superuser RLS role (`SET LOCAL ROLE pos_app`) inside an active transaction.
 *
 * @param client - Connected PoolClient already inside `BEGIN`.
 * @param ctx - Verified tenant and outlet identifiers.
 * @param options - Lock and RLS role enforcement controls.
 * @example
 * await client.query('BEGIN');
 * await applyTenantScope(client, { tenantId, outletId }, { lock: true });
 */
export async function applyTenantScope(
  client: PoolClient,
  ctx?: Partial<TenantContext>,
  options?: Pick<TenantTransactionOptions, 'lock' | 'enforceRlsRole'>
): Promise<void> {
  const { tenantId, outletId } = normalizeTenantContext(ctx);
  const acquireLock = options?.lock ?? false;

  if (acquireLock) {
    await client.query(
      `SELECT
         set_config('app.current_tenant_id', $1, true),
         set_config('app.current_outlet_id', $2, true),
         pg_advisory_xact_lock($3, hashtext($1))`,
      [tenantId, outletId, TENANT_TX_LOCK_NAMESPACE]
    );
  } else {
    await client.query(
      `SELECT
         set_config('app.current_tenant_id', $1, true),
         set_config('app.current_outlet_id', $2, true)`,
      [tenantId, outletId]
    );
  }

  if (shouldEnforceRlsRole(options?.enforceRlsRole)) {
    await client.query('SET LOCAL ROLE pos_app');
  }
}

/**
 * Starts a serialized tenant-partitioned transaction on an existing PoolClient.
 * Tenant A mutations never block Tenant B mutations because the advisory lock key is hashed per tenant.
 *
 * @param client - Connected PoolClient from `db.connect()`.
 * @param ctx - Optional verified TenantContext (defaults to single-store default tenant when omitted).
 * @example
 * await beginTransaction(client, tenantCtx);
 */
export async function beginTransaction(
  client: PoolClient,
  ctx?: Partial<TenantContext>
): Promise<void> {
  await client.query('BEGIN');
  await applyTenantScope(client, ctx, { lock: true });
}

/**
 * Runs an async callback inside a tenant-scoped PostgreSQL transaction with automatic
 * `COMMIT`, `ROLLBACK`, `SET LOCAL ROLE pos_app`, and `client.release()` cleanup.
 *
 * @param ctx - Verified TenantContext.
 * @param fn - Callback receiving the scoped PoolClient.
 * @param options - Optional lock/readOnly configuration.
 * @returns Callback return value after COMMIT succeeds.
 * @example
 * const rows = await withTenantTransaction(ctx, async (client) => (await client.query('SELECT * FROM warung.products')).rows);
 */
export async function withTenantTransaction<T>(
  ctx: TenantContext,
  fn: (client: PoolClient) => Promise<T>,
  options?: TenantTransactionOptions
): Promise<T> {
  const readOnly = options?.readOnly ?? false;
  const lock = options?.lock ?? !readOnly;
  const client = await db.connect();
  let inTx = false;

  try {
    await client.query(readOnly ? 'BEGIN READ ONLY' : 'BEGIN');
    inTx = true;
    await applyTenantScope(client, ctx, {
      lock,
      enforceRlsRole: options?.enforceRlsRole,
    });
    const result = await fn(client);
    await client.query('COMMIT');
    inTx = false;
    return result;
  } catch (err) {
    if (inTx) {
      await client.query('ROLLBACK').catch(() => {});
    }
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Runs a read-only callback inside a single tenant-scoped transaction (no advisory lock, RLS enforced).
 * Compatible with PgBouncer transaction pooling and single-connection PGlite test instances.
 *
 * @param ctx - Verified TenantContext.
 * @param fn - Callback receiving the read-only PoolClient.
 * @returns Callback result.
 * @example
 * const count = await withTenantRead(ctx, async (c) => (await c.query('SELECT count(*) FROM warung.sales')).rows[0]);
 */
export async function withTenantRead<T>(
  ctx: TenantContext,
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  return withTenantTransaction(ctx, fn, { readOnly: true, lock: false });
}

/**
 * Executes a single parameterized SQL query within a tenant-scoped RLS transaction.
 *
 * @param ctx - Verified TenantContext.
 * @param text - Parameterized SQL statement.
 * @param values - Bind parameters.
 * @param options - Optional readOnly/lock controls (defaults to unlocked write-capable transaction).
 * @returns Standard pg QueryResult.
 * @example
 * const { rows } = await tenantQuery(ctx, 'SELECT id, name FROM warung.customers WHERE is_active = true', [], { readOnly: true });
 */
export async function tenantQuery<T extends QueryResultRow = QueryResultRow>(
  ctx: TenantContext,
  text: string,
  values?: unknown[],
  options?: TenantTransactionOptions
): Promise<QueryResult<T>> {
  const readOnly = options?.readOnly ?? false;
  const lock = options?.lock ?? false;
  return withTenantTransaction(
    ctx,
    client => (values && values.length > 0 ? client.query<T>(text, values) : client.query<T>(text)),
    { readOnly, lock, enforceRlsRole: options?.enforceRlsRole }
  );
}
