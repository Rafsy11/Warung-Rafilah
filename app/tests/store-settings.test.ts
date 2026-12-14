import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { NextRequest } from 'next/server';
import {
  DEFAULT_STORE_SETTINGS,
  normalizeStoreSettings,
  sanitizeStoreSettingsPatch,
  slugifyStoreName,
} from '../lib/store-settings-types';
import { generateEscPosCommands } from '../lib/print/bluetooth';
import { migrate } from '../scripts/migrate.mjs';
import { db } from '../lib/db';
import { GET as getStoreSettingsRoute, PATCH as patchStoreSettingsRoute } from '../app/api/store-settings/route';
import { GET as getPublicStoreRoute } from '../app/api/store-settings/public/route';
import { GET as getRebalanceStatusRoute } from '../app/api/agent/rebalance-status/route';

test('sanitizeStoreSettingsPatch validates and normalizes store profile fields', () => {
  const empty = sanitizeStoreSettingsPatch({});
  assert.equal(empty.valid, false);

  const shortName = sanitizeStoreSettingsPatch({ store_name: 'A' });
  assert.equal(shortName.valid, false);

  const badBool = sanitizeStoreSettingsPatch({ ppob_enabled: 'yes' });
  assert.equal(badBool.valid, false);

  const valid = sanitizeStoreSettingsPatch({
    store_name: '  Kopi Senja Nusantara\u0007  ',
    store_subtitle: '  Kafe & Roastery  ',
    store_address: 'Jl. Kenanga No. 8',
    store_phone: '08123456789',
    qris_nmid: 'ID1020999888777',
    receipt_footer: 'Sampai jumpa lagi!',
    auto_print_receipt: true,
    ppob_enabled: false,
    onboarding_dismissed: true,
  });
  assert.equal(valid.valid, true);
  assert.equal(valid.patch.store_name, 'Kopi Senja Nusantara');
  assert.equal(valid.patch.auto_print_receipt, true);
  assert.equal(valid.patch.ppob_enabled, false);
  assert.equal(valid.patch.onboarding_dismissed, true);
});

test('normalizeStoreSettings and slugifyStoreName handle missing or special-char inputs', () => {
  assert.deepEqual(normalizeStoreSettings(null), DEFAULT_STORE_SETTINGS);
  assert.equal(normalizeStoreSettings({ store_name: '   ' }).store_name, DEFAULT_STORE_SETTINGS.store_name);
  assert.equal(slugifyStoreName('Toko Berkah & Jaya!'), 'Toko_Berkah_Jaya');
  assert.equal(slugifyStoreName('   '), 'Fahinex_POS');
});

test('generateEscPosCommands prints dynamic store name, address, and footer without hardcoded branding', () => {
  const bytes = generateEscPosCommands(
    {
      type: 'warung',
      transaction_code: 'TRX-001',
      cashier: 'Budi',
      items: [{ name: 'Kopi Susu', qty: 2, unit_price: 15000, subtotal: 30000 }],
      total: 30000,
      payment_method: 'CASH',
      payment_received: 50000,
      change: 20000,
      timestamp: new Date('2026-12-14T10:00:00Z'),
    },
    32,
    {
      store_name: 'Kedai Nusantara',
      store_address: 'Jl. Merdeka 10',
      store_phone: '0811223344',
      receipt_footer: 'Hatur Nuhun!',
    }
  );
  const decoded = new TextDecoder().decode(bytes);
  assert.match(decoded, /KEDAI NUSANTARA/);
  assert.match(decoded, /Jl\. Merdeka 10/);
  assert.match(decoded, /Telp: 0811223344/);
  assert.match(decoded, /Hatur Nuhun!/);
  assert.doesNotMatch(decoded, /WARUNG RAFILAH/i);
});

test('store-settings API and PPOB-gated rebalance-status behave cleanly on fresh UMKM install', async () => {
  const pg = new PGlite({ extensions: { uuid_ossp, pgcrypto, pg_trgm } });
  const client = {
    async query(sql: string, params?: unknown[]) {
      const result = params?.length ? await pg.query(sql, params) : (await pg.exec(sql)).at(-1)!;
      return { rows: result.rows as Record<string, unknown>[], rowCount: result.rows.length || result.affectedRows || 0 };
    },
    release() {},
  };

  const originalQuery = db.query;
  const originalConnect = db.connect;
  db.query = client.query as typeof db.query;
  db.connect = (async () => client) as unknown as typeof db.connect;

  try {
    await pg.exec("DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='pos_admin') THEN CREATE ROLE pos_admin; END IF; END $$;");
    await pg.exec(await readFile('../db/init/001_schema.sql', 'utf8'));
    await pg.exec(await readFile('../db/init/002_local_master_products.sql', 'utf8'));
    await migrate(client, path.resolve('migrations'));

    const ownerId = (await client.query("SELECT id FROM core.users WHERE username='admin'")).rows[0].id as string;
    const shiftId = randomUUID();
    await client.query(
      `INSERT INTO warung.cashier_sessions(id, cashier_id, status, starting_cash) VALUES ($1, $2, 'open', 250000)`,
      [shiftId, ownerId]
    );

    // 1. Fresh install has ppob_enabled = false -> zero PPOB critical alert even with 0 float
    const healthyRes = await getRebalanceStatusRoute(
      new NextRequest('http://localhost/api/agent/rebalance-status', {
        headers: { 'x-user-id': ownerId, 'x-user-role': 'owner' },
      })
    );
    assert.equal(healthyRes.status, 200);
    const healthyBody = await healthyRes.json();
    assert.equal(healthyBody.ppob_enabled, false);
    assert.equal(healthyBody.status, 'healthy');
    assert.equal(healthyBody.alerts.length, 0);

    // 2. Cashier cannot PATCH store settings (403)
    const cashierPatch = await patchStoreSettingsRoute(
      new NextRequest('http://localhost/api/store-settings', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', 'x-user-id': ownerId, 'x-user-role': 'cashier' },
        body: JSON.stringify({ store_name: 'Illegal Rename' }),
      })
    );
    assert.equal(cashierPatch.status, 403);

    // 3. Owner PATCHes store settings & enables PPOB
    const ownerPatch = await patchStoreSettingsRoute(
      new NextRequest('http://localhost/api/store-settings', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', 'x-user-id': ownerId, 'x-user-role': 'owner' },
        body: JSON.stringify({
          store_name: 'Toko Sejahtera',
          store_subtitle: 'Sembako & Harian',
          qris_nmid: 'ID1020555444333',
          auto_print_receipt: true,
          ppob_enabled: true,
        }),
      })
    );
    assert.equal(ownerPatch.status, 200);
    const patched = await ownerPatch.json();
    assert.equal(patched.store_name, 'Toko Sejahtera');
    assert.equal(patched.auto_print_receipt, true);
    assert.equal(patched.ppob_enabled, true);

    // 4. Public branding endpoint exposes only name & subtitle (never NMID or flags)
    const pubRes = await getPublicStoreRoute();
    const pubBody = await pubRes.json();
    assert.deepEqual(pubBody, {
      store_name: 'Toko Sejahtera',
      store_subtitle: 'Sembako & Harian',
    });

    // 5. Authenticated GET returns persisted settings
    const getRes = await getStoreSettingsRoute(
      new NextRequest('http://localhost/api/store-settings', {
        headers: { 'x-user-id': ownerId, 'x-user-role': 'cashier' },
      })
    );
    assert.equal(getRes.status, 200);
    const loaded = await getRes.json();
    assert.equal(loaded.qris_nmid, 'ID1020555444333');

    // 6. With ppob_enabled = true and 0 float, rebalance-status now warns about PPOB float
    const ppobRes = await getRebalanceStatusRoute(
      new NextRequest('http://localhost/api/agent/rebalance-status', {
        headers: { 'x-user-id': ownerId, 'x-user-role': 'owner' },
      })
    );
    const ppobBody = await ppobRes.json();
    assert.equal(ppobBody.ppob_enabled, true);
    assert.equal(ppobBody.status, 'critical');
    assert.ok(ppobBody.alerts.some((a: string) => a.includes('SALDO FLOAT PPOB KRITIS')));
  } finally {
    db.query = originalQuery;
    db.connect = originalConnect;
    await pg.close();
  }
});
