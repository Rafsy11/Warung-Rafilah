import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrate } from '../../app/scripts/migrate.mjs';

const require = createRequire(new URL('../../app/package.json', import.meta.url));
const pg = require('pg');

const dbName = process.env.POSTGRES_DB || '';
if (!/^pos_test_[a-z0-9_]+$/.test(dbName)) {
  console.error(`Refusing to reset non-test database "${dbName}". POSTGRES_DB must match /^pos_test_[a-z0-9_]+$/.`);
  process.exit(1);
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const appDir = path.join(repoRoot, 'app');

const client = new pg.Client({
  host: process.env.PGHOST || '127.0.0.1',
  port: Number(process.env.PGPORT || 5432),
  user: process.env.POSTGRES_USER || 'pos_admin',
  password: process.env.POSTGRES_PASSWORD || 'pos_password_123',
  database: dbName,
  connectionTimeoutMillis: 10000,
});

try {
  await client.connect();
  await client.query('DROP SCHEMA IF EXISTS warung, agent, core CASCADE;');
  await client.query(
    "DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='pos_admin') THEN CREATE ROLE pos_admin; END IF; END $$;"
  );
  await client.query(await readFile(path.join(repoRoot, 'db/init/001_schema.sql'), 'utf8'));
  await client.query(await readFile(path.join(repoRoot, 'db/init/002_local_master_products.sql'), 'utf8'));
  await migrate(client, path.join(appDir, 'migrations'));

  // Deterministic seed fixtures for whole-app HTTP behavioral recording.
  await client.query(
    "UPDATE core.users SET pin_hash = crypt('admin1234', gen_salt('bf', 4)) WHERE username = 'admin'"
  );
  await client.query(`
    INSERT INTO core.users (id, username, pin_hash, full_name, role, is_active)
    VALUES
      ('11111111-1111-4111-8111-111111111111', 'kasir1', crypt('123456', gen_salt('bf', 4)), 'Kasir Test', 'cashier', true),
      ('22222222-2222-4222-8222-222222222222', 'agen1',  crypt('123456', gen_salt('bf', 4)), 'Agen Test',  'agent_operator', true)
    ON CONFLICT (username) DO NOTHING
  `);
  await client.query(`
    INSERT INTO warung.products (id, barcode, name, category, unit, cost_price, sell_price, stock_qty, reorder_threshold)
    VALUES
      ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', '8992761111111', 'Indomie Goreng', 'Makanan', 'pcs', 2800, 3500, 100, 10),
      ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2', '8992761222222', 'Aqua 600ml', 'Minuman', 'botol', 2500, 4000, 50, 12)
    ON CONFLICT (barcode) DO NOTHING
  `);
  await client.query(`
    INSERT INTO warung.customers (id, name, phone, current_debt, credit_limit, is_active)
    VALUES
      ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', 'Bu Siti', '081234567890', 50000, 200000, true)
    ON CONFLICT (id) DO NOTHING
  `);
} finally {
  await client.end();
}
