import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { PGlite } from '@electric-sql/pglite';
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { migrate } from '../scripts/migrate.mjs';
import { db } from '../lib/db';
import { DEFAULT_TENANT_ID, DEFAULT_OUTLET_ID } from '../lib/tenant';
import {
  PLATFORM_ADMIN_COOKIE,
  createPlatformAdminCookieValue,
} from '../lib/auth/platform-admin';
import { PATCH as platformPatchTenant, DELETE as platformDeleteTenant } from '../app/api/platform/tenants/[id]/route';
import { DELETE as deleteOutletRoute } from '../app/api/outlets/[id]/route';
import { POST as closeShiftRoute } from '../app/api/cashier-sessions/close/route';
import { buildPrintableReceiptHtml, type WarungReceiptData } from '../lib/print/receipt';
import { buildWhatsAppReceiptText } from '../lib/loyalty/whatsapp-receipt';
import { generateEscPosCommands } from '../lib/print/escpos';

const APP_ROOT = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(APP_ROOT, '..');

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

test('QA-05: HTML, WhatsApp, and ESC/POS receipts separate Reward Stempel, Diskon Member, and Pakai Cashback', () => {
  const receipt: WarungReceiptData = {
    type: 'warung',
    transaction_code: 'TRX-GAP-001',
    cashier: 'Kasir Uji',
    items: [{ name: 'Kopi Susu', qty: 2, unit_price: 20_000, subtotal: 40_000 }],
    total: 25_000,
    discount: 0,
    payment_method: 'CASH',
    payment_received: 50_000,
    change: 25_000,
    timestamp: new Date('2027-01-02T03:00:00Z'),
    customer_id: 'cust-1',
    customer_name: 'Rina',
    loyalty_reward_discount: 15_000,
    loyalty_stamp_reward_discount: 5_000,
    loyalty_member_discount: 4_000,
    loyalty_cashback_redeemed: 6_000,
    loyalty_cashback_earned: 0,
    loyalty_cashback_balance: 12_000,
    loyalty_stamps_earned: 1,
    loyalty_stamp_balance: 4,
    loyalty_stamps_target: 10,
    loyalty_total_visits: 7,
  };

  const html = buildPrintableReceiptHtml(receipt, { store_name: 'Kopi Kita' });
  assert.match(html, /Reward Stempel/);
  assert.match(html, /Diskon Member/);
  assert.match(html, /Pakai Cashback/);

  const wa = buildWhatsAppReceiptText(receipt, { store_name: 'Kopi Kita' });
  assert.match(wa, /Reward Stempel:/);
  assert.match(wa, /Diskon Member:/);
  assert.match(wa, /Pakai Cashback:/);

  const esc = Buffer.from(
    generateEscPosCommands(receipt, 32, { store_name: 'Kopi Kita' })
  ).toString('latin1');
  assert.match(esc, /Reward Stempel/);
  assert.match(esc, /Diskon Member/);
  assert.match(esc, /Pakai Cashback/);
  assert.match(esc, /Saldo CB/);
});

test('QA-19, QA-02, QA-05, QA-06, QA-07, QA-08, QA-09, QA-15, QA-17 static regression checks', async () => {
  const pageSrc = await readApp('app/page.tsx');
  const lockSrc = await readApp('components/pos/CashierLockOverlay.tsx');
  const shellSrc = await readApp('components/layout/AppShell.tsx');
  const bottomNavSrc = await readApp('components/layout/BottomNav.tsx');
  const paymentSrc = await readApp('components/pos/PaymentPanel.tsx');
  const providerSrc = await readApp('components/providers/StoreSettingsProvider.tsx');
  const platformSrc = await readApp('components/platform/PlatformAdminConsole.tsx');
  const productsTabSrc = await readApp('components/pos/admin/ProductManagementTab.tsx');
  const stockAuditSrc = await readApp('components/pos/admin/StockAuditTabs.tsx');
  const tiersSrc = await readApp('components/pos/WholesaleTiersEditor.tsx');
  const warehouseSrc = await readApp('components/pos/WarehouseStockView.tsx');
  const opnameSrc = await readApp('components/pos/admin/BulkStockOpnamePanel.tsx');
  const discountsSrc = await readApp('components/pos/admin/DiscountsTab.tsx');
  const staffTabSrc = await readApp('components/pos/admin/StaffManagementTab.tsx');
  const staffRouteSrc = await readApp('app/api/staff/route.ts');
  const desktopJs = await readRepo('desktop/ui/pos-app.js');
  const desktopHtml = await readRepo('desktop/ui/pos.html');

  // QA-19: Lock screen cannot be bypassed via Ganti Akun when shift is open
  assert.match(lockSrc, /canForceLogout\?:\s*boolean/);
  assert.match(pageSrc, /canForceLogout=\{!\(userRole === 'cashier' && Boolean\(activeSession\)\)\}/);
  const onForceLogoutIdx = pageSrc.indexOf('onForceLogout=');
  assert.ok(onForceLogoutIdx > 0);
  const onForceLogoutSnippet = pageSrc.slice(onForceLogoutIdx, onForceLogoutIdx + 280);
  assert.doesNotMatch(onForceLogoutSnippet, /setIsScreenLocked\(false\)/);
  assert.doesNotMatch(onForceLogoutSnippet, /removeItem\(lockStorageKey\)/);
  assert.match(shellSrc, /fahinex_screen_locked:/);

  // QA-02: clearProductCache must run BEFORE setProductCacheScope; X-Outlet-Reassigned wired
  const clearIdx = pageSrc.indexOf('clearProductCache();', pageSrc.indexOf('checkReassignment'));
  const scopeIdx = pageSrc.indexOf('setProductCacheScope(tenantIdRef.current, nextOutletId);');
  assert.ok(clearIdx > 0 && scopeIdx > clearIdx, 'clearProductCache() must precede setProductCacheScope()');
  assert.match(pageSrc, /fahinex-outlet-reassigned/);
  assert.match(warehouseSrc, /X-Outlet-Reassigned/);
  assert.match(warehouseSrc, /fahinex-outlet-reassigned/);
  assert.match(staffTabSrc, /migrasi/i);

  // QA-05: page.tsx reads reward_unlocked (not eligible_for_reward)
  assert.doesNotMatch(pageSrc, /eligible_for_reward/);
  assert.match(pageSrc, /reward_unlocked/);
  assert.match(pageSrc, /skipped_free_items/);
  assert.match(pageSrc, /Pembelian ke-/);

  // QA-06 & QA-07: wholesale validity dates & batch expiry inputs across restock flows
  assert.match(pageSrc, /starts_at:\s*t\.starts_at\s*\?\?\s*null/);
  assert.match(pageSrc, /expires_at:\s*t\.expires_at\s*\?\?\s*null/);
  assert.match(productsTabSrc, /id="quick-restock-expiry"/);
  assert.match(productsTabSrc, /previousValue:\s*restockQtyStr/);
  assert.match(stockAuditSrc, /nearestExpiryDate/);
  assert.match(warehouseSrc, /setRestockExpiry\(''\)/);
  assert.match(tiersSrc, /Isi minimal tanggal mulai atau tanggal berakhir/);

  // QA-09: Admin RBAC UI & runtime guards
  assert.doesNotMatch(bottomNavSrc, /userRole !== 'warehouse'[\s\S]{0,200}Cetak Struk/);
  assert.match(pageSrc, /id="pos-role-loading-shell"/);

  // QA-18 & QA-11 & QA-01 & QA-03: polling, tenant_name header, public platform-admin, on-error contrast
  assert.match(shellSrc, /NOTIFICATIONS_POLL_MS\s*=\s*60_000/);
  assert.match(shellSrc, /storeSettings\.tenant_name/);
  assert.match(providerSrc, /'\/platform-admin'/);
  assert.match(platformSrc, /id="platform-duration-confirm-dialog"/);
  assert.match(platformSrc, /text-\[var\(--on-error\)\]/);

  // QA-04: explicit-branch owner excluded from other branches
  assert.match(staffRouteSrc, /m\.role = 'owner' AND m\.outlet_id IS NULL/);
  assert.match(staffTabSrc, /m\.role === 'owner' && !m\.outlet_id/);

  // QA-15: numeric warnings surfaced in opname & discounts
  assert.match(opnameSrc, /res\.warning/);
  assert.match(discountsSrc, /sanitizeNumericFieldInput/);

  // QA-17: Web offline cashback disabled & Desktop auto-sync dead identifiers removed
  assert.match(paymentSrc, /Penukaran cashback (&|&amp;) bonus gratis memerlukan koneksi online/);
  assert.doesNotMatch(desktopJs, /state\.outboxCount/);
  assert.doesNotMatch(desktopJs, /refreshOutboxAndStats/);
  assert.match(desktopJs, /report\.synced_count/);
  assert.match(desktopJs, /getScopePendingCount\(\)/);
  assert.match(desktopJs, /sanitizeDesktopNumeric/);
  assert.match(desktopHtml, /id="manual-qty"[^>]*type="text"/);
  assert.match(desktopHtml, /id="manual-price"[^>]*type="text"/);
});

test('PGlite integration: QA-10/QA-16 trial adjust, QA-14 tenant delete, QA-12 outlet delete, QA-18 early shift close', async () => {
  const prevSecret = process.env.PLATFORM_ADMIN_SECRET;
  process.env.PLATFORM_ADMIN_SECRET = 'test-platform-admin-secret-at-least-24-chars';

  const pg = new PGlite({ extensions: { uuid_ossp, pgcrypto, pg_trgm } });
  const client = {
    async query(sql: string, params?: unknown[]) {
      const result = params?.length ? await pg.query(sql, params) : (await pg.exec(sql)).at(-1)!;
      return {
        rows: result.rows as Record<string, unknown>[],
        rowCount: result.rows.length || result.affectedRows || 0,
      };
    },
    release() {},
  };

  const originalQuery = db.query;
  const originalConnect = db.connect;
  db.query = client.query as typeof db.query;
  db.connect = (async () => client) as unknown as typeof db.connect;

  try {
    await pg.exec(
      "DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='pos_admin') THEN CREATE ROLE pos_admin; END IF; END $$;"
    );
    await pg.exec(await readFile('../db/init/001_schema.sql', 'utf8'));
    await pg.exec(await readFile('../db/init/002_local_master_products.sql', 'utf8'));
    await migrate(client, path.resolve('migrations'));

    // Seed trial tenant + archived tenant + second outlet on default tenant
    const trialTenantRes = await client.query(
      `INSERT INTO core.tenants (name, slug, status, plan_tier, trial_ends_at, subscription_ends_at, grace_days)
       VALUES ('Trial Cafe', 'trial-cafe', 'trial', 'pro', now() + interval '14 days', NULL, 3)
       RETURNING id, trial_ends_at`
    );
    const trialTenantId = String(trialTenantRes.rows[0].id);
    const origTrialEndsMs = new Date(trialTenantRes.rows[0].trial_ends_at as string | Date).getTime();

    // QA-10/QA-16: adjust_days: -5 on trial keeps status='trial', subscription_ends_at=NULL, state='trial'
    const trialPatchRes = await platformPatchTenant(
      new Request(`http://localhost/api/platform/tenants/${trialTenantId}`, {
        method: 'PATCH',
        headers: makePlatformHeaders(),
        body: JSON.stringify({ adjust_days: -5 }),
      }),
      { params: Promise.resolve({ id: trialTenantId }) }
    );
    assert.equal(trialPatchRes.status, 200);
    const trialPatchBody = await trialPatchRes.json();
    assert.equal(trialPatchBody.tenant.status, 'trial');
    assert.equal(trialPatchBody.tenant.subscription_ends_at, null);
    assert.equal(trialPatchBody.tenant.subscription.state, 'trial');
    const newTrialEndsMs = new Date(trialPatchBody.tenant.trial_ends_at).getTime();
    assert.ok(newTrialEndsMs < origTrialEndsMs, 'Trial expiry should decrease by ~5 days');

    // QA-16: trial_ends_at with +07:00 WIB offset accepted cleanly
    const wibDateRes = await platformPatchTenant(
      new Request(`http://localhost/api/platform/tenants/${trialTenantId}`, {
        method: 'PATCH',
        headers: makePlatformHeaders(),
        body: JSON.stringify({ trial_ends_at: '2027-02-01T23:59:59+07:00' }),
      }),
      { params: Promise.resolve({ id: trialTenantId }) }
    );
    assert.equal(wibDateRes.status, 200);
    const wibDateBody = await wibDateRes.json();
    assert.equal(wibDateBody.tenant.status, 'trial');
    assert.equal(wibDateBody.tenant.subscription_ends_at, null);

    // QA-10: archived tenant rejects extend_days with 409
    const archivedTenantRes = await client.query(
      `INSERT INTO core.tenants (name, slug, status, plan_tier, trial_ends_at, deleted_at)
       VALUES ('Archived Shop', 'archived-shop', 'archived', 'starter', now() - interval '10 days', now())
       RETURNING id`
    );
    const archivedTenantId = String(archivedTenantRes.rows[0].id);
    const archivedExtendRes = await platformPatchTenant(
      new Request(`http://localhost/api/platform/tenants/${archivedTenantId}`, {
        method: 'PATCH',
        headers: makePlatformHeaders(),
        body: JSON.stringify({ extend_days: 30 }),
      }),
      { params: Promise.resolve({ id: archivedTenantId }) }
    );
    assert.equal(archivedExtendRes.status, 409);
    assert.equal((await archivedExtendRes.json()).error.code, 'archived_tenant_must_reactivate');

    // QA-14: DELETE tenant handles null JSON body (400) and cross-tenant sales FK safely (no 25P02)
    const nullTenantDelRes = await platformDeleteTenant(
      new Request(`http://localhost/api/platform/tenants/${archivedTenantId}`, {
        method: 'DELETE',
        headers: makePlatformHeaders(),
        body: 'null',
      }),
      { params: Promise.resolve({ id: archivedTenantId }) }
    );
    assert.equal(nullTenantDelRes.status, 400);

    const crossUserRes = await client.query(
      `INSERT INTO core.users (username, pin_hash, full_name, role, is_active)
       VALUES ('cross.cashier', crypt('Pass1234', gen_salt('bf', 10)), 'Cross Cashier', 'cashier', true)
       RETURNING id`
    );
    const crossUserId = String(crossUserRes.rows[0].id);
    await client.query(
      `INSERT INTO core.tenant_memberships (tenant_id, user_id, role, is_active)
       VALUES ($1, $2, 'cashier', true)`,
      [archivedTenantId, crossUserId]
    );
    // Author a sale in DEFAULT_TENANT_ID (without active membership there) to prove NOT NULL FK is preserved safely
    await client.query(
      `INSERT INTO warung.sales (
         tenant_id, outlet_id, transaction_code, cashier_id, subtotal, total_amount, payment_method, status
       ) VALUES ($1, $2, 'CROSS-REF-001', $3, 10000, 10000, 'cash', 'completed')`,
      [DEFAULT_TENANT_ID, DEFAULT_OUTLET_ID, crossUserId]
    );
    // QA2-10: newly archived tenant is blocked by mandatory 60-day backup retention
    const blockedRetentionDelRes = await platformDeleteTenant(
      new Request(`http://localhost/api/platform/tenants/${archivedTenantId}`, {
        method: 'DELETE',
        headers: makePlatformHeaders(),
        body: JSON.stringify({ confirmSlug: 'archived-shop' }),
      }),
      { params: Promise.resolve({ id: archivedTenantId }) }
    );
    assert.equal(blockedRetentionDelRes.status, 409);
    assert.equal((await blockedRetentionDelRes.json()).error.code, 'retention_period_active');

    // Backdate deleted_at past 60 days so permanent delete proceeds cleanly
    await client.query(
      `UPDATE core.tenants SET deleted_at = now() - interval '61 days' WHERE id = $1`,
      [archivedTenantId]
    );
    const okTenantDelRes = await platformDeleteTenant(
      new Request(`http://localhost/api/platform/tenants/${archivedTenantId}`, {
        method: 'DELETE',
        headers: makePlatformHeaders(),
        body: JSON.stringify({ confirmSlug: 'archived-shop' }),
      }),
      { params: Promise.resolve({ id: archivedTenantId }) }
    );
    assert.equal(okTenantDelRes.status, 200);
    const stillExists = await client.query('SELECT id FROM core.users WHERE id = $1', [crossUserId]);
    assert.equal(stillExists.rows.length, 1, 'Cross-tenant referenced user must survive tenant delete');

    // QA-12: DELETE outlet handles null JSON body (400) and deletes branch with only deactivated staff
    const ownerRes = await client.query(
      `INSERT INTO core.users (username, pin_hash, full_name, role, is_active)
       VALUES ('owner.gap', crypt('Owner123', gen_salt('bf', 10)), 'Owner Gap', 'owner', true)
       RETURNING id`
    );
    const ownerId = String(ownerRes.rows[0].id);
    await client.query(
      `INSERT INTO core.tenant_memberships (tenant_id, user_id, outlet_id, role, is_active)
       VALUES ($1, $2, NULL, 'owner', true)`,
      [DEFAULT_TENANT_ID, ownerId]
    );
    const inactiveBranchRes = await client.query(
      `INSERT INTO core.outlets (tenant_id, name, is_default, is_active)
       VALUES ($1, 'Cabang Nonaktif Uji', false, false)
       RETURNING id`,
      [DEFAULT_TENANT_ID]
    );
    const inactiveBranchId = String(inactiveBranchRes.rows[0].id);
    const inactiveStaffRes = await client.query(
      `INSERT INTO core.users (username, pin_hash, full_name, role, is_active)
       VALUES ('staf.nonaktif.uji', crypt('Kasir123', gen_salt('bf', 10)), 'Staf Nonaktif', 'cashier', false)
       RETURNING id`
    );
    await client.query(
      `INSERT INTO core.tenant_memberships (tenant_id, user_id, outlet_id, role, is_active)
       VALUES ($1, $2, $3, 'cashier', false)`,
      [DEFAULT_TENANT_ID, inactiveStaffRes.rows[0].id, inactiveBranchId]
    );

    const ownerHeaders = {
      'content-type': 'application/json',
      'x-user-id': ownerId,
      'x-user-role': 'owner',
      'x-tenant-id': DEFAULT_TENANT_ID,
      'x-outlet-id': DEFAULT_OUTLET_ID,
    };

    const nullOutletDel = await deleteOutletRoute(
      new NextRequest(`http://localhost/api/outlets/${inactiveBranchId}`, {
        method: 'DELETE',
        headers: ownerHeaders,
        body: 'null',
      }),
      { params: Promise.resolve({ id: inactiveBranchId }) }
    );
    assert.equal(nullOutletDel.status, 400);

    const okOutletDel = await deleteOutletRoute(
      new NextRequest(`http://localhost/api/outlets/${inactiveBranchId}`, {
        method: 'DELETE',
        headers: ownerHeaders,
        body: JSON.stringify({ confirmName: 'Cabang Nonaktif Uji' }),
      }),
      { params: Promise.resolve({ id: inactiveBranchId }) }
    );
    assert.equal(okOutletDel.status, 200);
    const branchGone = await client.query('SELECT id FROM core.outlets WHERE id = $1', [inactiveBranchId]);
    assert.equal(branchGone.rows.length, 0);

    // QA-18: Early shift close detects >6h early (e.g. opened 08:00 WIB, closed 15:00 WIB vs 22:00 WIB)
    //        and overnight schedule (e.g. opened 18:00 WIB, closed 23:30 WIB vs 01:00 WIB)
    const cashierRes = await client.query(
      `INSERT INTO core.users (username, pin_hash, full_name, role, is_active)
       VALUES ('kasir.early', crypt('Kasir123', gen_salt('bf', 10)), 'Kasir Early', 'cashier', true)
       RETURNING id`
    );
    const cashierId = String(cashierRes.rows[0].id);
    await client.query(
      `INSERT INTO core.tenant_memberships (tenant_id, user_id, outlet_id, role, is_active)
       VALUES ($1, $2, $3, 'cashier', true)`,
      [DEFAULT_TENANT_ID, cashierId, DEFAULT_OUTLET_ID]
    );

    // QA-18: Early shift close detects >6h early (7h = 420m before scheduled close) using real DB clock
    const nowWib = new Date(Date.now() + 7 * 3600_000);
    const nowWibMin = nowWib.getUTCHours() * 60 + nowWib.getUTCMinutes();
    const schedMin7h = (nowWibMin + 420) % 1440;
    const schedHhMm = `${String(Math.floor(schedMin7h / 60)).padStart(2, '0')}:${String(schedMin7h % 60).padStart(2, '0')}`;

    await client.query(
      `UPDATE core.outlets SET shift_closing_time = $1, shift_early_close_threshold_minutes = 30, shift_min_duration_minutes = 0 WHERE id = $2`,
      [schedHhMm, DEFAULT_OUTLET_ID]
    );
    await client.query(
      `INSERT INTO warung.cashier_sessions (tenant_id, outlet_id, cashier_id, starting_cash, status, opened_at)
       VALUES ($1, $2, $3, 100000, 'open', now() - interval '60 minutes')`,
      [DEFAULT_TENANT_ID, DEFAULT_OUTLET_ID, cashierId]
    );
    const closeRes1 = await closeShiftRoute(
      new NextRequest('http://localhost/api/cashier-sessions/close', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-user-id': cashierId,
          'x-user-role': 'cashier',
          'x-tenant-id': DEFAULT_TENANT_ID,
          'x-outlet-id': DEFAULT_OUTLET_ID,
        },
        body: JSON.stringify({ actualCash: 100000 }),
      })
    );
    assert.equal(closeRes1.status, 200);
    const notif1 = await client.query(
      `SELECT category, metadata FROM warung.owner_notifications WHERE category = 'shift_early_close' ORDER BY created_at DESC LIMIT 1`
    );
    assert.equal(notif1.rows.length, 1, 'Expected early-close notification for 7h-early close (including overnight wrap)');
    const meta1 = notif1.rows[0].metadata as { minutes_early?: number };
    assert.ok(
      typeof meta1.minutes_early === 'number' && meta1.minutes_early >= 418 && meta1.minutes_early <= 421,
      `Expected ~420 minutes early, got ${meta1.minutes_early}`
    );
  } finally {
    process.env.PLATFORM_ADMIN_SECRET = prevSecret;
    db.query = originalQuery;
    db.connect = originalConnect;
    await pg.close();
  }
});
