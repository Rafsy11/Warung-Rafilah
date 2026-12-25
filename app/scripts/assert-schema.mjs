import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const OPTIONAL_MIGRATIONS = new Set(['007_waha_debt_alert_workflow.sql']);
const DEFAULT_MIGRATIONS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../migrations');

/**
 * Verifies that every required SQL migration file in `directory` is recorded in `warung.schema_migrations`.
 * Startup fails loudly with the exact missing migration list instead of referencing a hardcoded filename.
 *
 * @param client - Connected PostgreSQL client (or compatible queryable test double).
 * @param directory - Path to the SQL migrations directory.
 * @returns List of applied migration filenames verified against disk.
 * @example
 * await assertSchemaReady(client);
 */
export async function assertSchemaReady(client, directory = DEFAULT_MIGRATIONS_DIR) {
  const files = (await readdir(directory)).filter(f => f.endsWith('.sql')).sort();
  if (!files.length) {
    throw new Error('File migrasi tidak ditemukan; startup dibatalkan.');
  }

  const requiredFiles = files.filter(f => !OPTIONAL_MIGRATIONS.has(f));
  const appliedRes = await client.query('SELECT filename FROM warung.schema_migrations');
  const appliedSet = new Set((appliedRes.rows || []).map(r => String(r.filename)));

  const missing = requiredFiles.filter(f => !appliedSet.has(f));
  if (missing.length > 0) {
    throw new Error(
      `Schema belum siap (${missing.length} migrasi belum diterapkan: ${missing.join(', ')}). Jalankan bash deploy-update.sh dengan backup eksternal.`
    );
  }

  return requiredFiles;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  async function main() {
    const client = new pg.Client({
      host: process.env.PGHOST,
      port: Number(process.env.PGPORT || 5432),
      user: process.env.POSTGRES_USER,
      password: process.env.POSTGRES_PASSWORD,
      database: process.env.POSTGRES_DB,
      connectionTimeoutMillis: 10000,
    });

    try {
      await client.connect();
      await assertSchemaReady(client);
    } catch (error) {
      console.error('POS tidak dimulai:', error.message);
      process.exitCode = 1;
    } finally {
      await client.end();
    }
  }
  main();
}
