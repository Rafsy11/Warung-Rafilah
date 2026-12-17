import { Pool } from 'pg';
import { requireProductionEnv } from '@/lib/runtime-env';

const globalForPg = global as unknown as { pgPool?: Pool; pgPoolKey?: string };

function parseBoundedInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number.parseInt(raw ?? '', 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

const pgHost = process.env.PGHOST || 'localhost';
const pgPort = parseBoundedInt(process.env.PGPORT, 5432, 1, 65535);
const pgUser = process.env.POSTGRES_USER || 'pos_admin';
const pgDatabase = process.env.POSTGRES_DB || 'pos_production';
const pgPoolMin = parseBoundedInt(process.env.PG_POOL_MIN, 2, 0, 100);
const pgPoolMax = parseBoundedInt(process.env.PG_POOL_MAX, 8, Math.max(1, pgPoolMin), 200);
const pgIdleTimeoutMs = parseBoundedInt(process.env.PG_IDLE_TIMEOUT_MS, 30_000, 1_000, 600_000);
const pgConnectTimeoutMs = parseBoundedInt(process.env.PG_CONNECT_TIMEOUT_MS, 5_000, 500, 60_000);
const pgStatementTimeoutMs = parseBoundedInt(process.env.PG_STATEMENT_TIMEOUT_MS, 10_000, 1_000, 120_000);

const poolKey = `${pgHost}:${pgPort}:${pgUser}:${pgDatabase}:${pgPoolMin}:${pgPoolMax}:${pgStatementTimeoutMs}`;

if (globalForPg.pgPool && globalForPg.pgPoolKey !== poolKey) {
  const stalePool = globalForPg.pgPool;
  globalForPg.pgPool = undefined;
  void stalePool.end().catch(() => {});
}

const pool = globalForPg.pgPool ?? new Pool({
  host: pgHost,
  port: pgPort,
  user: pgUser,
  password: process.env.NODE_ENV === 'production'
    ? requireProductionEnv('POSTGRES_PASSWORD')
    : (process.env.POSTGRES_PASSWORD || 'pos_password_123'),
  database: pgDatabase,
  options: '-c timezone=Asia/Jakarta',
  min: pgPoolMin,
  max: pgPoolMax,
  idleTimeoutMillis: pgIdleTimeoutMs,
  connectionTimeoutMillis: pgConnectTimeoutMs,
  statement_timeout: pgStatementTimeoutMs,
});

globalForPg.pgPool = pool;
globalForPg.pgPoolKey = poolKey;
export const db = pool;
