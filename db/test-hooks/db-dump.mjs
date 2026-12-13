import { createRequire } from 'node:module';

const require = createRequire(new URL('../../app/package.json', import.meta.url));
const pg = require('pg');

const dbName = process.env.POSTGRES_DB || '';
if (!/^pos_test_[a-z0-9_]+$/.test(dbName)) {
  console.error(`Refusing to dump non-test database "${dbName}". POSTGRES_DB must match /^pos_test_[a-z0-9_]+$/.`);
  process.exit(1);
}

const client = new pg.Client({
  host: process.env.PGHOST || '127.0.0.1',
  port: Number(process.env.PGPORT || 5432),
  user: process.env.POSTGRES_USER || 'pos_admin',
  password: process.env.POSTGRES_PASSWORD || 'pos_password_123',
  database: dbName,
  connectionTimeoutMillis: 10000,
});

const TABLES = [
  ['core', 'users', 'SELECT username, full_name, role, is_active FROM core.users ORDER BY username'],
  ['core', 'sessions_count', 'SELECT count(*)::text AS active_sessions FROM core.sessions WHERE expires_at > now()'],
  ['core', 'audit_logs', 'SELECT action, status, error_message FROM core.audit_logs ORDER BY id'],
  ['warung', 'products', 'SELECT barcode, name, cost_price::text, sell_price::text, stock_qty::text, is_active FROM warung.products ORDER BY barcode'],
  ['warung', 'customers', 'SELECT name, phone, current_debt::text, credit_limit::text, is_active FROM warung.customers ORDER BY name'],
  ['warung', 'discounts', 'SELECT name, discount_type, value_type, discount_value::text, min_purchase_amount::text, is_active FROM warung.discounts ORDER BY name'],
  ['warung', 'cashier_sessions', 'SELECT status, starting_cash::text, expected_cash::text, actual_cash::text FROM warung.cashier_sessions ORDER BY opened_at, id'],
  ['warung', 'sales', 'SELECT transaction_code, subtotal::text, discount::text, total_amount::text, payment_method, payment_received::text, status FROM warung.sales ORDER BY transaction_code'],
  ['warung', 'stock_movements', 'SELECT product_id::text, movement_type, qty_change::text FROM warung.stock_movements ORDER BY id'],
  ['warung', 'debt_ledger', 'SELECT customer_id::text, entry_type, amount::text, balance_after::text, payment_method FROM warung.debt_ledger ORDER BY id'],
  ['agent', 'float_ledger', 'SELECT entry_type, amount::text, balance_after::text FROM agent.float_ledger ORDER BY id'],
];

try {
  await client.connect();
  const out = {};
  for (const [schema, table, sql] of TABLES) {
    const res = await client.query(sql);
    out[`${schema}.${table}`] = res.rows;
  }
  console.log(JSON.stringify(out, null, 2));
} finally {
  await client.end();
}
