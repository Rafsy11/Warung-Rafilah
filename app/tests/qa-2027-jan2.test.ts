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
import { migrate } from '../scripts/migrate.mjs';
import { db } from '../lib/db';
import { DEFAULT_TENANT_ID, DEFAULT_OUTLET_ID } from '../lib/tenant';
import { evaluateEarlyShiftClose } from '../lib/shift-early-close';
import {
  computeGlobalDiscountAmount,
  formatDiscountBadgeText,
  selectBestGlobalDiscount,
} from '../lib/pos/discounts';
import { evaluateTenantRetention } from '../lib/saas/plans';
import {
  ensureStockTrendNotifications,
  resolveNotificationPeriods,
  resolveStockTrendRange,
} from '../lib/reports/stock-trends';
import { APP_RELEASE_VERSION, CURRENT_RELEASE_NOTES } from '../lib/release-notes';
import {
  PLATFORM_ADMIN_COOKIE,
  createPlatformAdminCookieValue,
} from '../lib/auth/platform-admin';
import { POST as signupPost } from '../app/api/auth/signup/route';
import { POST as outletsPost } from '../app/api/outlets/route';
import { GET as staffGet } from '../app/api/staff/route';
import { POST as salesPost } from '../app/api/sales/route';
import { GET as saleDetailGet } from '../app/api/sales/[id]/route';
import { POST as closeShiftPost } from '../app/api/cashier-sessions/close/route';
import { GET as notificationsGet } from '../app/api/notifications/route';
import { GET as batchesGet, POST as batchesPost } from '../app/api/products/[id]/batches/route';
import { GET as movementProofGet } from '../app/api/products/stock-movements/[id]/proof/route';
import {
  PATCH as platformPatchTenant,
  DELETE as platformDeleteTenant,
} from '../app/api/platform/tenants/[id]/route';
import { GET as stockTrendsGet } from '../app/api/reports/stock-trends/route';
import { GET as netProfitGet } from '../app/api/reports/net-profit/route';

const APP_ROOT = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(APP_ROOT, '..');
const SAMPLE_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2Z0AAAAASUVORK5CYII=';

async function readApp(rel: string): Promise<string> {
  return readFile(path.join(APP_ROOT, rel), 'utf8');
}

async function readRepo(rel: string): Promise<string> {
  return readFile(path.join(REPO_ROOT, rel), 'utf8');
}

function makePlatformHeaders(): Record<string, string> {
  const token = createPlatformAdminCookieValue();
  return {
    'content-type': 'application/json',
    cookie: `${PLATFORM_ADMIN_COOKIE}=${token}`,
  };
}

test('QA2 unit: early shift close, global discounts, retention, trend ranges, and release notes', () => {
  // QA2-01: evaluateEarlyShiftClose (exact 30m, >12h early, overnight, min duration)
  const sameDayEarly = evaluateEarlyShiftClose({
    openedAt: new Date('2027-01-02T01:00:00Z'), // 08:00 WIB
    closedAt: new Date('2027-01-02T14:30:00Z'), // 21:30 WIB
    shiftClosingTime: '22:00',
    thresholdMinutes: 30,
    minDurationMinutes: 0,
  });
  assert.ok(sameDayEarly, 'Exact 30 min early close must trigger alert');
  assert.equal(sameDayEarly.minutesEarly, 30);

  const farEarly13h = evaluateEarlyShiftClose({
    openedAt: new Date('2027-01-02T01:00:00Z'), // 08:00 WIB
    closedAt: new Date('2027-01-02T02:00:00Z'), // 09:00 WIB
    shiftClosingTime: '22:00',
    thresholdMinutes: 30,
    minDurationMinutes: 0,
  });
  assert.ok(farEarly13h, '>12h early close must still trigger alert');
  assert.equal(farEarly13h.minutesEarly, 13 * 60);

  const overnightEarly = evaluateEarlyShiftClose({
    openedAt: new Date('2027-01-02T11:00:00Z'), // 18:00 WIB
    closedAt: new Date('2027-01-02T16:30:00Z'), // 23:30 WIB
    shiftClosingTime: '01:00',
    thresholdMinutes: 30,
    minDurationMinutes: 0,
  });
  assert.ok(overnightEarly, 'Overnight schedule early close must trigger alert');
  assert.equal(overnightEarly.minutesEarly, 90);

  const minDurAlert = evaluateEarlyShiftClose({
    openedAt: new Date('2027-01-02T01:00:00Z'),
    closedAt: new Date('2027-01-02T02:00:00Z'), // 60m elapsed
    shiftClosingTime: null,
    thresholdMinutes: 30,
    minDurationMinutes: 120,
  });
  assert.ok(minDurAlert, 'Short shift below min duration must trigger alert');
  assert.ok(minDurAlert.reasons.some(r => r.includes('durasi shift')));

  // QA2-02: Global discount calculation, best selection, and uniform badge labels
  const now = new Date('2027-01-02T05:00:00Z');
  const promos = [
    {
      id: 'g-small',
      name: 'Hemat 5%',
      discount_type: 'global' as const,
      value_type: 'percentage' as const,
      discount_value: 5,
      min_purchase_amount: 0,
      is_active: true,
      starts_at: null,
      expires_at: null,
    },
    {
      id: 'g-big',
      name: 'Cashback Weekend',
      discount_type: 'global' as const,
      value_type: 'fixed' as const,
      discount_value: 15_000,
      min_purchase_amount: 50_000,
      is_active: true,
      starts_at: null,
      expires_at: null,
    },
  ];
  assert.equal(computeGlobalDiscountAmount(promos[1], 40_000, now), 0);
  assert.equal(computeGlobalDiscountAmount(promos[1], 60_000, now), 15_000);
  assert.equal(selectBestGlobalDiscount(promos, 40_000, now)?.discount.id, 'g-small');
  assert.equal(selectBestGlobalDiscount(promos, 60_000, now)?.discount.id, 'g-big');
  assert.equal(
    formatDiscountBadgeText({
      name: 'Promo Beras',
      discount_type: 'product',
      value_type: 'fixed',
      discount_value: 3000,
    }),
    'Individu · Promo Beras (-Rp 3.000)'
  );
  assert.equal(
    formatDiscountBadgeText({
      name: 'Diskon Minuman',
      discount_type: 'category',
      value_type: 'percentage',
      discount_value: 10,
    }),
    'Kategori · Diskon Minuman (-10%)'
  );
  assert.match(formatDiscountBadgeText(promos[1]), /^Global · Cashback Weekend \(-Rp 15\.000/);

  // QA2-10: 60-day backup retention evaluator
  const refNow = new Date('2027-03-03T00:00:00Z');
  assert.equal(evaluateTenantRetention('active', null, refNow).can_permanent_delete, false);
  const ret0 = evaluateTenantRetention('archived', refNow.toISOString(), refNow);
  assert.equal(ret0.can_permanent_delete, false);
  assert.equal(ret0.days_remaining, 60);
  const ret59 = evaluateTenantRetention(
    'archived',
    new Date(refNow.getTime() - 59 * 86_400_000).toISOString(),
    refNow
  );
  assert.equal(ret59.can_permanent_delete, false);
  assert.equal(ret59.days_remaining, 1);
  const ret60 = evaluateTenantRetention(
    'archived',
    new Date(refNow.getTime() - 60 * 86_400_000).toISOString(),
    refNow
  );
  assert.equal(ret60.can_permanent_delete, true);
  assert.equal(ret60.days_remaining, 0);

  // QA2-12: Trend range & notification periods
  // 2027-01-02 is Saturday -> current Mon..Sat week spans 6 days inclusive
  const wk = resolveStockTrendRange({ preset: 'weekly', now: new Date('2027-01-02T05:00:00Z') });
  assert.equal(wk.preset, 'weekly');
  assert.equal(wk.startDate, '2026-12-28');
  assert.equal(wk.endDate, '2027-01-02');
  assert.equal(wk.days, 6);
  const last7 = resolveStockTrendRange({ preset: '7days', now: new Date('2027-01-02T05:00:00Z') });
  assert.equal(last7.days, 7);
  const periods = resolveNotificationPeriods(new Date('2027-01-02T05:00:00Z'));
  assert.equal(periods.length, 2);
  assert.equal(periods[0].category, 'stock_trend_weekly');
  assert.equal(periods[1].category, 'stock_trend_monthly');

  // QA2-14: Release notes bumped to 2.6.0
  assert.equal(APP_RELEASE_VERSION, '2.6.0');
  assert.ok(CURRENT_RELEASE_NOTES.length >= 4);
});

test('QA2 static UI assertions cover qty input, lock screen, conversion label, charts, retention, and sync', async () => {
  const [
    cartTable,
    pageTsx,
    offlineJs,
    lockOverlay,
    conversionTab,
    accountingTab,
    platformConsole,
    appShell,
  ] = await Promise.all([
    readApp('components/pos/CartTable.tsx'),
    readApp('app/page.tsx'),
    readRepo('desktop/ui/pos-app.js'),
    readApp('components/pos/CashierLockOverlay.tsx'),
    readApp('components/pos/admin/ProductConversionTab.tsx'),
    readApp('components/pos/admin/FinancialAccountingTab.tsx'),
    readApp('components/platform/PlatformAdminConsole.tsx'),
    readApp('components/layout/AppShell.tsx'),
  ]);

  // QA2-04: Alphanumeric lock overlay without numpad or 6-dot indicator
  assert.match(lockOverlay, /MAX_PIN_LENGTH = 64/);
  assert.doesNotMatch(lockOverlay, /KEYPAD_DIGITS/);
  assert.doesNotMatch(lockOverlay, /DOT_DISPLAY_COUNT/);
  assert.match(lockOverlay, /canForceLogout\?: boolean/);

  // QA2-06: Conversion label keeps asterisk attached and preserves xl:w-[336px]
  assert.match(conversionTab, /xl:w-\[336px\]/);
  assert.match(conversionTab, /\\u00A0/);

  // QA2-07: Keyboard qty input in desktop+compact CartTable, catalog panel/sheet, and offline POS
  assert.ok((cartTable.match(/<CartQtyInput/g) || []).length >= 2);
  assert.ok((pageTsx.match(/<CartQtyInput/g) || []).length >= 2);
  assert.match(offlineJs, /mQtyInput\.className = 'qty-step-input'/);

  // QA2-09 & QA2-12: AppShell titles and direct online sync
  assert.match(appShell, /Notifikasi & Aktivitas Toko/);
  assert.match(appShell, /Sinkronkan Data &amp; Antrean|Sinkronkan Data & Antrean/);

  // QA2-10: Platform admin restore & retention badge
  assert.match(platformConsole, /Pulihkan/);
  assert.match(platformConsole, /Backup wajib:/);

  // QA2-13: Financial accounting charts & 6 period filters
  assert.match(accountingTab, /<FinancialCharts/);
  for (const label of ['Hari Ini', '7 Hari Terakhir', 'Mingguan', 'Bulanan', 'Tahunan', 'Kustom']) {
    assert.ok(accountingTab.includes(label), `Missing period filter "${label}"`);
  }
});

test('QA2 PGlite integration: QA2-01, 02, 03, 05, 08, 10, 11, 12, 13', async () => {
  const pg = new PGlite({ extensions: { uuid_ossp, pgcrypto, pg_trgm } });
  const originalConnect = db.connect.bind(db);
  const originalQuery = db.query.bind(db);

  const mockClient = {
    async query(sql: string, params?: unknown[]) {
      const res = params?.length ? await pg.query(sql, params) : (await pg.exec(sql)).at(-1)!;
      return {
        rows: res?.rows ?? [],
        rowCount: res?.affectedRows ?? res?.rows?.length ?? 0,
      };
    },
    release() {},
  };

  Object.assign(db, {
    connect: async () => mockClient,
    query: (sql: string, params?: unknown[]) => mockClient.query(sql, params),
  });

  const prevPlatformSecret = process.env.PLATFORM_ADMIN_SECRET;
  const prevOrigin = process.env.ALLOWED_ORIGIN;
  process.env.PLATFORM_ADMIN_SECRET = 'qa2-platform-secret-long-enough-32chars';
  process.env.ALLOWED_ORIGIN = 'http://localhost:3000';

  try {
    await pg.exec(
      "DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='pos_admin') THEN CREATE ROLE pos_admin; END IF; END $$;"
    );
    await pg.exec(await readFile('../db/init/001_schema.sql', 'utf8'));
    await pg.exec(await readFile('../db/init/002_local_master_products.sql', 'utf8'));
    await migrate(mockClient, path.resolve('migrations'));

    // QA2-03 & QA2-05: Signup creates owner with outlet_id = NULL and split_payment_enabled = true
    const signupRes = await signupPost(
      new Request('http://localhost:3000/api/auth/signup', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          fullName: 'Owner QA2',
          storeName: 'Toko QA2 Nusantara',
          email: 'owner.qa2@fahinex.test',
          password: 'Password123',
          acceptedTerms: true,
        }),
      })
    );
    assert.equal(signupRes.status, 201, await signupRes.clone().text());
    const signupBody = await signupRes.json();
    const tenantId = String(signupBody.user.tenant_id);
    const branch1Id = String(signupBody.user.outlet_id);
    const ownerId = String(signupBody.user.id);

    const ownerMem = await mockClient.query(
      'SELECT outlet_id FROM core.tenant_memberships WHERE tenant_id = $1 AND user_id = $2',
      [tenantId, ownerId]
    );
    assert.equal((ownerMem.rows[0] as { outlet_id: string | null }).outlet_id, null, 'Primary owner must have NULL outlet_id');

    const branch1Set = await mockClient.query(
      'SELECT split_payment_enabled FROM core.outlets WHERE id = $1',
      [branch1Id]
    );
    assert.equal((branch1Set.rows[0] as { split_payment_enabled: boolean }).split_payment_enabled, true, 'Default split_payment_enabled must be true');

    // Upgrade to pro to create branch 2 and verify owner visibility + split default + shift config inherit
    await mockClient.query(
      `UPDATE core.tenants SET plan_tier = 'pro', status = 'active' WHERE id = $1`,
      [tenantId]
    );
    const nowWib = new Date(Date.now() + 7 * 3600_000);
    const schedMin = (nowWib.getUTCHours() * 60 + nowWib.getUTCMinutes() + 180) % 1440;
    const schedHhMm = `${String(Math.floor(schedMin / 60)).padStart(2, '0')}:${String(schedMin % 60).padStart(2, '0')}`;
    await mockClient.query(
      `UPDATE core.outlets SET shift_closing_time = $1, shift_early_close_threshold_minutes = 30 WHERE id = $2`,
      [schedHhMm, branch1Id]
    );

    const branch2Res = await outletsPost(
      new NextRequest('http://localhost/api/outlets', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-user-id': ownerId,
          'x-user-role': 'owner',
          'x-tenant-id': tenantId,
          'x-outlet-id': branch1Id,
        },
        body: JSON.stringify({ name: 'Cabang Dua QA2' }),
      })
    );
    assert.equal(branch2Res.status, 201, await branch2Res.clone().text());
    const branch2 = (await branch2Res.json()).outlet;
    assert.equal(branch2.split_payment_enabled, true);

    const staffBranch2Res = await staffGet(
      new NextRequest(`http://localhost/api/staff?outlet_id=${branch2.id}`, {
        headers: {
          'x-user-id': ownerId,
          'x-user-role': 'owner',
          'x-tenant-id': tenantId,
          'x-outlet-id': String(branch2.id),
        },
      })
    );
    assert.equal(staffBranch2Res.status, 200);
    const staffBranch2 = await staffBranch2Res.json();
    assert.ok(
      staffBranch2.items.some((s: { id: string; role: string }) => s.id === ownerId && s.role === 'owner'),
      'Primary owner must remain visible in staff list on branch 2'
    );

    // Seed cashier, admin, warehouse, products & active shift on branch1
    const cashierId = randomUUID();
    const adminId = randomUUID();
    const warehouseId = randomUUID();
    await mockClient.query(
      `INSERT INTO core.users (id, username, pin_hash, full_name, role, is_active) VALUES
       ($1, 'kasir.qa2', crypt('Kasir123', gen_salt('bf', 10)), 'Kasir QA2', 'cashier', true),
       ($2, 'admin.qa2', crypt('Admin123', gen_salt('bf', 10)), 'Admin QA2', 'admin', true),
       ($3, 'gudang.qa2', crypt('Gudang123', gen_salt('bf', 10)), 'Gudang QA2', 'warehouse', true)`,
      [cashierId, adminId, warehouseId]
    );
    await mockClient.query(
      `INSERT INTO core.tenant_memberships (tenant_id, user_id, outlet_id, role, is_active) VALUES
       ($1, $2, $5, 'cashier', true),
       ($1, $3, $5, 'admin', true),
       ($1, $4, $5, 'warehouse', true)`,
      [tenantId, cashierId, adminId, warehouseId, branch1Id]
    );

    const prodA = randomUUID();
    const prodDead = randomUUID();
    await mockClient.query(
      `INSERT INTO warung.products (id, tenant_id, outlet_id, barcode, name, category, unit, cost_price, sell_price, stock_qty, is_active) VALUES
       ($1, $3, $4, 'QA2-A', 'Susu FEFO', 'Minuman', 'pcs', 5000, 10000, 5, true),
       ($2, $3, $4, 'QA2-D', 'Produk Diam', 'Umum', 'pcs', 4000, 8000, 10, true)`,
      [prodA, prodDead, tenantId, branch1Id]
    );

    // QA2-11: Warehouse adding batch without proof returns 400; with proof returns 201 & stores proof + notif
    const noProofRes = await batchesPost(
      new NextRequest(`http://localhost/api/products/${prodA}/batches`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-user-id': warehouseId,
          'x-user-role': 'warehouse',
          'x-tenant-id': tenantId,
          'x-outlet-id': branch1Id,
        },
        body: JSON.stringify({ action: 'add', qty: 4, expiry_date: '2027-02-01' }),
      }),
      { params: Promise.resolve({ id: prodA }) }
    );
    assert.equal(noProofRes.status, 400);

    const withProofRes = await batchesPost(
      new NextRequest(`http://localhost/api/products/${prodA}/batches`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-user-id': warehouseId,
          'x-user-role': 'warehouse',
          'x-tenant-id': tenantId,
          'x-outlet-id': branch1Id,
        },
        body: JSON.stringify({
          action: 'add',
          qty: 4,
          expiry_date: '2027-02-01',
          batch_code: 'B-NEW-EXP',
          proofImageData: SAMPLE_PNG_DATA_URL,
        }),
      }),
      { params: Promise.resolve({ id: prodA }) }
    );
    assert.equal(withProofRes.status, 201, await withProofRes.clone().text());
    const withProofBody = await withProofRes.json();
    assert.equal(withProofBody.has_proof_image, true);
    assert.ok(withProofBody.proof_movement_id);

    // QA2-08: Existing untracked stock (5) should have materialized into BATCH-AWAL ahead of/alongside B-NEW-EXP
    const batchListRes = await batchesGet(
      new NextRequest(`http://localhost/api/products/${prodA}/batches`, {
        headers: {
          'x-user-id': ownerId,
          'x-user-role': 'owner',
          'x-tenant-id': tenantId,
          'x-outlet-id': branch1Id,
        },
      }),
      { params: Promise.resolve({ id: prodA }) }
    );
    assert.equal(batchListRes.status, 200);
    const batchList = await batchListRes.json();
    assert.ok(batchList.batches.some((b: { batch_code: string }) => b.batch_code === 'BATCH-AWAL'));
    const newBatchRow = batchList.batches.find((b: { batch_code: string }) => b.batch_code === 'B-NEW-EXP');
    assert.equal(newBatchRow.has_proof_image, true);

    const proofFetchRes = await movementProofGet(
      new Request(`http://localhost/api/products/stock-movements/${newBatchRow.proof_movement_id}/proof`, {
        headers: {
          'x-user-id': ownerId,
          'x-user-role': 'owner',
          'x-tenant-id': tenantId,
          'x-outlet-id': branch1Id,
        },
      }),
      { params: Promise.resolve({ id: String(newBatchRow.proof_movement_id) }) }
    );
    assert.equal(proofFetchRes.status, 200);
    assert.match((await proofFetchRes.json()).proof_image_data, /^data:image\/png;base64,/);

    // Open shift for cashier
    await mockClient.query(
      `INSERT INTO warung.cashier_sessions (tenant_id, outlet_id, cashier_id, starting_cash, status, opened_at)
       VALUES ($1, $2, $3, 100000, 'open', now() - interval '60 minutes')`,
      [tenantId, branch1Id, cashierId]
    );

    // QA2-02: Global discount (>25%) validation & checkout + QA2-08 batch allocations in response/detail
    const globalDiscId = randomUUID();
    await mockClient.query(
      `INSERT INTO warung.discounts (id, tenant_id, outlet_id, name, discount_type, value_type, discount_value, min_purchase_amount, is_active)
       VALUES ($1, $2, $3, 'Promo Akbar 30%', 'global', 'percentage', 30, 30000, true)`,
      [globalDiscId, tenantId, branch1Id]
    );

    const badGlobalRes = await salesPost(
      new NextRequest('http://localhost/api/sales', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-user-id': cashierId,
          'x-user-role': 'cashier',
          'x-tenant-id': tenantId,
          'x-outlet-id': branch1Id,
        },
        body: JSON.stringify({
          checkout_key: randomUUID(),
          total_amount: 10000,
          discount: 3000,
          global_discount_id: globalDiscId,
          payment_method: 'CASH',
          payment_received: 7000,
          change_given: 0,
          items: [{ product_id: prodA, quantity: 1, unit_price: 10000, subtotal: 10000 }],
        }),
      })
    );
    assert.equal(badGlobalRes.status, 409);
    assert.equal((await badGlobalRes.json()).error.code, 'global_discount_invalid');

    // Selling 5 units consumes B-NEW-EXP (4, earlier expiry 2027-02-01) then BATCH-AWAL (1, null expiry)
    const okGlobalSaleRes = await salesPost(
      new NextRequest('http://localhost/api/sales', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-user-id': cashierId,
          'x-user-role': 'cashier',
          'x-tenant-id': tenantId,
          'x-outlet-id': branch1Id,
        },
        body: JSON.stringify({
          checkout_key: randomUUID(),
          total_amount: 50000,
          discount: 15000,
          global_discount_id: globalDiscId,
          payment_method: 'CASH',
          payment_received: 40000,
          change_given: 5000,
          items: [{ product_id: prodA, quantity: 5, unit_price: 10000, subtotal: 50000 }],
        }),
      })
    );
    assert.equal(okGlobalSaleRes.status, 201, await okGlobalSaleRes.clone().text());
    const okSale = await okGlobalSaleRes.json();
    assert.equal(okSale.global_discount_id, globalDiscId);
    assert.equal(okSale.item_batches[0].batches[0].batch_code, 'B-NEW-EXP');
    assert.equal(okSale.item_batches[0].batches[0].qty, 4);
    assert.equal(okSale.item_batches[0].batches[1].batch_code, 'BATCH-AWAL');
    assert.equal(okSale.item_batches[0].batches[1].qty, 1);

    const detailRes = await saleDetailGet(
      new NextRequest(`http://localhost/api/sales/${okSale.saleId}`, {
        headers: {
          'x-user-id': ownerId,
          'x-user-role': 'owner',
          'x-tenant-id': tenantId,
          'x-outlet-id': branch1Id,
        },
      }),
      { params: Promise.resolve({ id: okSale.saleId }) }
    );
    assert.equal(detailRes.status, 200);
    const detail = await detailRes.json();
    assert.equal(detail.receipt.items[0].batches.length, 2);

    // QA2-05: SPLIT payment succeeds by default on new tenant without enabling manually
    const splitSaleRes = await salesPost(
      new NextRequest('http://localhost/api/sales', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-user-id': cashierId,
          'x-user-role': 'cashier',
          'x-tenant-id': tenantId,
          'x-outlet-id': branch1Id,
        },
        body: JSON.stringify({
          checkout_key: randomUUID(),
          total_amount: 10000,
          payment_method: 'SPLIT',
          payment_received: 4000,
          split_cash_amount: 4000,
          split_qris_amount: 6000,
          change_given: 0,
          items: [{ product_id: prodA, quantity: 1, unit_price: 10000, subtotal: 10000 }],
        }),
      })
    );
    assert.equal(splitSaleRes.status, 201, await splitSaleRes.clone().text());
    const splitSale = await splitSaleRes.json();
    await mockClient.query(
      `UPDATE warung.sales SET status = 'completed' WHERE id = $1`,
      [splitSale.saleId]
    );

    // QA2-01: Early shift close returns early_close_alert and notifies Owner (even while viewing branch 2) & Admin
    const closeRes = await closeShiftPost(
      new NextRequest('http://localhost/api/cashier-sessions/close', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-user-id': cashierId,
          'x-user-role': 'cashier',
          'x-tenant-id': tenantId,
          'x-outlet-id': branch1Id,
        },
        body: JSON.stringify({ actualCash: 135000 }),
      })
    );
    assert.equal(closeRes.status, 200, await closeRes.clone().text());
    const closeBody = await closeRes.json();
    assert.ok(closeBody.early_close_alert);

    const ownerNotifRes = await notificationsGet(
      new NextRequest('http://localhost/api/notifications', {
        headers: {
          'x-user-id': ownerId,
          'x-user-role': 'owner',
          'x-tenant-id': tenantId,
          'x-outlet-id': String(branch2.id),
        },
      })
    );
    assert.equal(ownerNotifRes.status, 200);
    const ownerNotifs = await ownerNotifRes.json();
    const earlyItem = ownerNotifs.items.find(
      (n: { category: string; outlet_name?: string }) => n.category === 'shift_early_close'
    );
    assert.ok(earlyItem, 'Owner viewing branch 2 must see branch 1 early-close notification');
    assert.equal(earlyItem.outlet_name, 'Toko QA2 Nusantara');

    // QA2-12: Stock trends report RBAC (owner gets cost/margin, admin stripped) + idempotent notifications
    const ownerTrendRes = await stockTrendsGet(
      new NextRequest('http://localhost/api/reports/stock-trends?period=7days', {
        headers: {
          'x-user-id': ownerId,
          'x-user-role': 'owner',
          'x-tenant-id': tenantId,
          'x-outlet-id': branch1Id,
        },
      })
    );
    assert.equal(ownerTrendRes.status, 200);
    const ownerTrends = await ownerTrendRes.json();
    assert.equal(ownerTrends.trending_products[0].barcode, 'QA2-A');
    assert.ok(ownerTrends.weakest_products.some((p: { barcode: string }) => p.barcode === 'QA2-D'));
    assert.equal(typeof ownerTrends.summary.total_margin, 'number');

    const adminTrendRes = await stockTrendsGet(
      new NextRequest('http://localhost/api/reports/stock-trends?period=7days', {
        headers: {
          'x-user-id': adminId,
          'x-user-role': 'admin',
          'x-tenant-id': tenantId,
          'x-outlet-id': branch1Id,
        },
      })
    );
    assert.equal(adminTrendRes.status, 200);
    const adminTrends = await adminTrendRes.json();
    assert.equal('total_margin' in adminTrends.summary, false);
    assert.equal('cost_price' in adminTrends.trending_products[0], false);

    const firstGen = await ensureStockTrendNotifications({ tenantId, outletId: branch1Id });
    const secondGen = await ensureStockTrendNotifications({ tenantId, outletId: branch1Id });
    assert.ok(firstGen >= 0);
    assert.equal(secondGen, 0, 'Duplicate stock trend notifications must be prevented by dedupe_key');

    // QA2-13: Net-profit chart series & breakdowns (zero-filled, no total_receivable)
    const todayWib = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
    const sixDaysAgo = new Date(Date.now() + 7 * 3600_000 - 6 * 86_400_000).toISOString().slice(0, 10);
    const npRes = await netProfitGet(
      new NextRequest(
        `http://localhost/api/reports/net-profit?startDate=${sixDaysAgo}&endDate=${todayWib}&granularity=day`,
        {
          headers: {
            'x-user-id': ownerId,
            'x-user-role': 'owner',
            'x-tenant-id': tenantId,
            'x-outlet-id': branch1Id,
          },
        }
      )
    );
    assert.equal(npRes.status, 200);
    const npBody = await npRes.json();
    assert.equal(npBody.granularity, 'day');
    assert.equal(npBody.time_series.length, 7);
    assert.ok(Array.isArray(npBody.expense_by_category));
    assert.ok(Array.isArray(npBody.balance_sheet.inventory_by_category));
    assert.equal('total_receivable' in npBody.balance_sheet, false);

    // QA2-10: Tenant delete retention lifecycle (409 active -> archive -> 409 <60d -> restore -> archive + backdate -> 200)
    const tenantSlugRes = await mockClient.query('SELECT slug FROM core.tenants WHERE id = $1', [tenantId]);
    const tenantSlug = String((tenantSlugRes.rows[0] as { slug: string }).slug);

    const activeDel = await platformDeleteTenant(
      new Request(`http://localhost/api/platform/tenants/${tenantId}`, {
        method: 'DELETE',
        headers: makePlatformHeaders(),
        body: JSON.stringify({ confirmSlug: tenantSlug }),
      }),
      { params: Promise.resolve({ id: tenantId }) }
    );
    assert.equal(activeDel.status, 409);
    assert.equal((await activeDel.json()).error.code, 'tenant_must_be_archived');

    const archivePatch = await platformPatchTenant(
      new Request(`http://localhost/api/platform/tenants/${tenantId}`, {
        method: 'PATCH',
        headers: makePlatformHeaders(),
        body: JSON.stringify({ status: 'archived' }),
      }),
      { params: Promise.resolve({ id: tenantId }) }
    );
    assert.equal(archivePatch.status, 200);
    assert.equal((await archivePatch.json()).tenant.retention.can_permanent_delete, false);

    const earlyDel = await platformDeleteTenant(
      new Request(`http://localhost/api/platform/tenants/${tenantId}`, {
        method: 'DELETE',
        headers: makePlatformHeaders(),
        body: JSON.stringify({ confirmSlug: tenantSlug }),
      }),
      { params: Promise.resolve({ id: tenantId }) }
    );
    assert.equal(earlyDel.status, 409);
    assert.equal((await earlyDel.json()).error.code, 'retention_period_active');

    const restorePatch = await platformPatchTenant(
      new Request(`http://localhost/api/platform/tenants/${tenantId}`, {
        method: 'PATCH',
        headers: makePlatformHeaders(),
        body: JSON.stringify({ status: 'active' }),
      }),
      { params: Promise.resolve({ id: tenantId }) }
    );
    assert.equal(restorePatch.status, 200);
    assert.equal((await restorePatch.json()).tenant.deleted_at, null);

    await mockClient.query(
      `UPDATE core.tenants SET status = 'archived', deleted_at = now() - interval '61 days' WHERE id = $1`,
      [tenantId]
    );
    const finalDel = await platformDeleteTenant(
      new Request(`http://localhost/api/platform/tenants/${tenantId}`, {
        method: 'DELETE',
        headers: makePlatformHeaders(),
        body: JSON.stringify({ confirmSlug: tenantSlug }),
      }),
      { params: Promise.resolve({ id: tenantId }) }
    );
    assert.equal(finalDel.status, 200);

    // Ensure default tenant still intact
    const defExists = await mockClient.query('SELECT id FROM core.tenants WHERE id = $1', [DEFAULT_TENANT_ID]);
    assert.equal(defExists.rows.length, 1);
    const defOutlet = await mockClient.query('SELECT id FROM core.outlets WHERE id = $1', [DEFAULT_OUTLET_ID]);
    assert.equal(defOutlet.rows.length, 1);
  } finally {
    if (prevPlatformSecret === undefined) delete process.env.PLATFORM_ADMIN_SECRET;
    else process.env.PLATFORM_ADMIN_SECRET = prevPlatformSecret;
    if (prevOrigin === undefined) delete process.env.ALLOWED_ORIGIN;
    else process.env.ALLOWED_ORIGIN = prevOrigin;
    Object.assign(db, { connect: originalConnect, query: originalQuery });
    await pg.close();
  }
});
