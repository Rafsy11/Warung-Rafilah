import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

/**
 * Idempotent one-shot backfill for QA Jan 2, 2027 (run on production VPS after `migrate.mjs`).
 * Kept outside `042_qa_2027_jan2_enhancements.sql` so schema migrations remain strictly additive
 * and preserve zero-mutation upgrade guarantees (`verify-upgrade.mjs`).
 *
 * Actions:
 *   - QA2-03: Promote primary owners attached to their tenant's default outlet to `outlet_id = NULL`
 *             (co-owners intentionally scoped to non-default branches remain untouched).
 *   - QA2-05: Enable `split_payment_enabled = true` on existing outlets (and `core.store_settings` if present).
 *
 * @param {import('pg').Client} client - Connected PostgreSQL client with owner/admin privileges.
 * @returns {Promise<{ ownersUpdated: number; outletsUpdated: number; storeSettingsUpdated: number }>}
 */
export async function backfillQa2027Jan2(client) {
  await client.query('BEGIN');
  try {
    const ownerRes = await client.query(`
      UPDATE core.tenant_memberships tm
      SET outlet_id = NULL
      FROM core.outlets o
      WHERE tm.role = 'owner'
        AND tm.outlet_id = o.id
        AND tm.tenant_id = o.tenant_id
        AND o.is_default = true
    `);

    const outletRes = await client.query(`
      UPDATE core.outlets
      SET split_payment_enabled = true
      WHERE split_payment_enabled = false
    `);

    let storeSettingsUpdated = 0;
    const hasStoreSettings = (
      await client.query("SELECT to_regclass('core.store_settings') AS table_name")
    ).rows[0]?.table_name;
    if (hasStoreSettings) {
      const settingsRes = await client.query(`
        UPDATE core.store_settings
        SET split_payment_enabled = true
        WHERE split_payment_enabled = false
      `);
      storeSettingsUpdated = settingsRes.rowCount ?? 0;
    }

    await client.query('COMMIT');
    return {
      ownersUpdated: ownerRes.rowCount ?? 0,
      outletsUpdated: outletRes.rowCount ?? 0,
      storeSettingsUpdated,
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  async function main() {
    const client = new pg.Client({
      host: process.env.PGHOST || 'localhost',
      port: Number(process.env.PGPORT || 5432),
      user: process.env.POSTGRES_USER,
      password: process.env.POSTGRES_PASSWORD,
      database: process.env.POSTGRES_DB,
      connectionTimeoutMillis: 10000,
    });
    try {
      await client.connect();
      const result = await backfillQa2027Jan2(client);
      console.log(
        `Backfill QA2 complete: owners=${result.ownersUpdated}, outlets=${result.outletsUpdated}, store_settings=${result.storeSettingsUpdated}`
      );
    } catch (error) {
      console.error(error);
      process.exitCode = 1;
    } finally {
      await client.end();
    }
  }
  main();
}
