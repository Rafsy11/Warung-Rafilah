import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { NextRequest } from 'next/server';
import { PGlite } from '@electric-sql/pglite';
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { migrate } from '../scripts/migrate.mjs';
import { db } from '../lib/db';
import { DEFAULT_OUTLET_ID, DEFAULT_TENANT_ID } from '../lib/tenant';
import { jakartaDate } from '../lib/date';
import {
  DEFAULT_LOYALTY_PROGRAM,
  MAX_WHATSAPP_URL_LENGTH,
  buildWhatsAppReceiptText,
  buildWhatsAppShareUrl,
  computeLoyaltySaleEffect,
  formatPhoneDisplay,
  normalizeIndonesianPhone,
} from '../lib/loyalty/whatsapp-receipt';
import { GET as getCustomersRoute, POST as createCustomerRoute } from '../app/api/customers/route';
import { GET as getCustomerDetailRoute } from '../app/api/customers/[id]/route';
import { PATCH as patchLoyaltySettingsRoute } from '../app/api/loyalty/settings/route';
import { GET as getExpensesRoute, POST as createExpenseRoute } from '../app/api/expenses/route';
import { POST as createSaleRoute } from '../app/api/sales/route';
import { POST as cancelSaleRoute } from '../app/api/sales/cancel/route';
import { GET as getNetProfitRoute } from '../app/api/reports/net-profit/route';
import { GET as exportFinancialRoute } from '../app/api/exports/financial/route';
import { GET as healthRoute } from '../app/api/health/route';

function makeHeaders(opts: {
  userId: string;
  role: 'owner' | 'cashier' | 'warehouse';
  tenantId: string;
  outletId: string;
}): Record<string, string> {
  return {
    'content-type': 'application/json',
    'x-user-id': opts.userId,
    'x-user-role': opts.role,
    'x-tenant-id': opts.tenantId,
    'x-outlet-id': opts.outletId,
  };
}

test('Loyalty stamp math, Indonesian E.164 phone normalization, and WhatsApp receipt URL builder', () => {
  // Phone normalization
  assert.equal(normalizeIndonesianPhone('0812-3456-7890'), '6281234567890');
  assert.equal(normalizeIndonesianPhone('+62 812 3456 7890'), '6281234567890');
  assert.equal(normalizeIndonesianPhone('006281234567890'), '6281234567890');
  assert.equal(normalizeIndonesianPhone('81234567890'), '6281234567890');
  assert.equal(normalizeIndonesianPhone('12345'), null);
  assert.equal(normalizeIndonesianPhone('abc-def'), null);
  assert.equal(normalizeIndonesianPhone(''), null);

  // Display formatting
  assert.equal(formatPhoneDisplay('6281234567890'), '0812-3456-7890');
  assert.equal(formatPhoneDisplay('081234567890'), '0812-3456-7890');
  assert.equal(formatPhoneDisplay(null), '-');

  // Min-spend shortfall (no stamp earned)
  const belowMin = computeLoyaltySaleEffect({
    program: DEFAULT_LOYALTY_PROGRAM,
    currentBalance: 3,
    netBeforeReward: 7000,
    redeemRequested: false,
  });
  assert.equal(belowMin.canRedeem, false);
  assert.equal(belowMin.stampsEarned, 0);
  assert.equal(belowMin.shortfallForStamp, 3000);
  assert.equal(belowMin.nextStampBalance, 3);

  // Eligible earn (+1 stamp)
  const earnOne = computeLoyaltySaleEffect({
    program: DEFAULT_LOYALTY_PROGRAM,
    currentBalance: 9,
    netBeforeReward: 15000,
    redeemRequested: false,
  });
  assert.equal(earnOne.stampsEarned, 1);
  assert.equal(earnOne.stampsRedeemed, 0);
  assert.equal(earnOne.nextStampBalance, 10);

  // Redeem clamped to net subtotal & earn_on_redemption=false
  const redeemClamped = computeLoyaltySaleEffect({
    program: { ...DEFAULT_LOYALTY_PROGRAM, reward_discount_amount: 5000, earn_on_redemption: false },
    currentBalance: 10,
    netBeforeReward: 3000,
    redeemRequested: true,
  });
  assert.equal(redeemClamped.canRedeem, true);
  assert.equal(redeemClamped.stampsRedeemed, 10);
  assert.equal(redeemClamped.rewardDiscount, 3000);
  assert.equal(redeemClamped.stampsEarned, 0);
  assert.equal(redeemClamped.nextStampBalance, 0);

  // WhatsApp receipt summary for >18 items + loyalty footer
  const manyItems = Array.from({ length: 24 }, (_, idx) => ({
    name: `Produk Item Panjang Nomor ${idx + 1} Rasa Spesial`,
    qty: 2,
    unit_price: 5000,
    subtotal: 10000,
  }));
  const receiptText = buildWhatsAppReceiptText(
    {
      type: 'warung',
      transaction_code: 'TRX-20261220-0001',
      cashier: 'Kasir A',
      items: manyItems,
      total: 240000,
      discount: 0,
      payment_method: 'CASH',
      payment_received: 250000,
      change: 10000,
      timestamp: '2026-12-20T03:00:00Z',
      customer_name: 'Ibu Rina',
      loyalty_stamp_balance: 9,
      loyalty_stamps_target: 10,
    },
    {
      store_name: 'Warung Sejahtera',
      store_address: 'Jl. Melati No. 5',
      receipt_footer: 'Terima kasih & sampai jumpa!',
    }
  );
  assert.match(receiptText, /\(\+8 item lainnya\)/);
  assert.match(receiptText, /Stempel Member: \*9\/10\*/);

  // Share URL normalization, encoding & length cap
  const shareOk = buildWhatsAppShareUrl('0812-3456-7890', 'Halo & terima kasih #1');
  assert.equal(shareOk.ok, true);
  if (shareOk.ok) {
    assert.ok(shareOk.url.startsWith('https://wa.me/6281234567890?text='));
    assert.ok(shareOk.url.includes('%26'));
    assert.ok(shareOk.url.includes('%23'));
  }

  const hugeText = Array.from({ length: 120 }, (_, i) => `Baris Struk Panjang ${i}: Rp 100.000`).join('\n');
  const shareTruncated = buildWhatsAppShareUrl('081234567890', hugeText);
  assert.equal(shareTruncated.ok, true);
  if (shareTruncated.ok) {
    assert.equal(shareTruncated.truncated, true);
    assert.ok(shareTruncated.url.length <= MAX_WHATSAPP_URL_LENGTH);
  }

  const shareBad = buildWhatsAppShareUrl('123', 'Halo');
  assert.equal(shareBad.ok, false);
});

test('PGlite integration: migration 032 idempotency, RLS isolation, stamp earn/redeem/void reversal, and OPEX net profit + Excel', async () => {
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

    // Run migrate twice to verify 032 idempotency
    await migrate(client, path.resolve('migrations'));
    await migrate(client, path.resolve('migrations'));

    // Health endpoint recognizes migration 032
    const healthRes = await healthRoute();
    assert.equal(healthRes.status, 200);

    // Seed Owner A, Cashier A in default tenant/outlet
    const ownerAId = crypto.randomUUID();
    const cashierAId = crypto.randomUUID();
    await client.query(
      `INSERT INTO core.users (id, username, full_name, role, pin_hash, is_active)
       VALUES
         ($1, 'owner_a', 'Pemilik A', 'owner', 'hash', true),
         ($2, 'cashier_a', 'Kasir A', 'cashier', 'hash', true)`,
      [ownerAId, cashierAId]
    );
    await client.query(
      `INSERT INTO core.tenant_memberships (tenant_id, user_id, outlet_id, role, is_active)
       VALUES
         ($1, $2, $3, 'owner', true),
         ($1, $4, $3, 'cashier', true)`,
      [DEFAULT_TENANT_ID, ownerAId, DEFAULT_OUTLET_ID, cashierAId]
    );

    // Seed Tenant B + Outlet B + Owner B for RLS verification
    const tenantB = await client.query(
      `INSERT INTO core.tenants (slug, name, plan_tier, status)
       VALUES ('toko-b-loyalty', 'Toko B', 'pro', 'active')
       RETURNING id`
    );
    const tenantBId = String(tenantB.rows[0].id);
    const outletB = await client.query(
      `INSERT INTO core.outlets (tenant_id, name, is_default, is_active)
       VALUES ($1, 'Cabang B', true, true)
       RETURNING id`,
      [tenantBId]
    );
    const outletBId = String(outletB.rows[0].id);
    const ownerBId = crypto.randomUUID();
    await client.query(
      `INSERT INTO core.users (id, username, full_name, role, pin_hash, is_active)
       VALUES ($1, 'owner_b', 'Pemilik B', 'owner', 'hash', true)`,
      [ownerBId]
    );
    await client.query(
      `INSERT INTO core.tenant_memberships (tenant_id, user_id, outlet_id, role, is_active)
       VALUES ($1, $2, $3, 'owner', true)`,
      [tenantBId, ownerBId, outletBId]
    );

    const ownerAHeaders = makeHeaders({ userId: ownerAId, role: 'owner', tenantId: DEFAULT_TENANT_ID, outletId: DEFAULT_OUTLET_ID });
    const cashierAHeaders = makeHeaders({ userId: cashierAId, role: 'cashier', tenantId: DEFAULT_TENANT_ID, outletId: DEFAULT_OUTLET_ID });
    const ownerBHeaders = makeHeaders({ userId: ownerBId, role: 'owner', tenantId: tenantBId, outletId: outletBId });

    // 1. Customer enrollment, duplicate 409, last-4 search
    const createCustRes = await createCustomerRoute(
      new NextRequest('http://localhost/api/customers', {
        method: 'POST',
        headers: ownerAHeaders,
        body: JSON.stringify({ name: 'Budi Santoso', phone: '0812-9876-5432' }),
      })
    );
    assert.equal(createCustRes.status, 201);
    const createdCust = (await createCustRes.json()).customer;
    const customerId = String(createdCust.id);
    assert.equal(createdCust.phone_normalized, '6281298765432');

    const dupRes = await createCustomerRoute(
      new NextRequest('http://localhost/api/customers', {
        method: 'POST',
        headers: cashierAHeaders,
        body: JSON.stringify({ name: 'Duplikat', phone: '+62 812 9876 5432' }),
      })
    );
    assert.equal(dupRes.status, 409);

    const searchRes = await getCustomersRoute(
      new NextRequest('http://localhost/api/customers?search=5432', { headers: cashierAHeaders })
    );
    assert.equal(searchRes.status, 200);
    const searchJson = await searchRes.json();
    assert.equal(searchJson.items.length, 1);
    assert.equal(searchJson.items[0].id, customerId);

    // 2. Loyalty settings RBAC & update (target=2, min=5000, reward=3000)
    const cashierProgRes = await patchLoyaltySettingsRoute(
      new NextRequest('http://localhost/api/loyalty/settings', {
        method: 'PATCH',
        headers: cashierAHeaders,
        body: JSON.stringify({ stamps_target: 5 }),
      })
    );
    assert.equal(cashierProgRes.status, 403);

    const ownerProgRes = await patchLoyaltySettingsRoute(
      new NextRequest('http://localhost/api/loyalty/settings', {
        method: 'PATCH',
        headers: ownerAHeaders,
        body: JSON.stringify({
          enabled: true,
          stamps_target: 2,
          min_spend_per_stamp: 5000,
          reward_discount_amount: 3000,
          earn_on_redemption: false,
        }),
      })
    );
    assert.equal(ownerProgRes.status, 200);

    // 3. Open shift for Cashier A, earn 2 stamps via 2 sales, redeem on 3rd sale
    await client.query(
      `INSERT INTO warung.cashier_sessions (tenant_id, outlet_id, cashier_id, starting_cash, status)
       VALUES ($1, $2, $3, 100000, 'open')`,
      [DEFAULT_TENANT_ID, DEFAULT_OUTLET_ID, cashierAId]
    );

    const makeManualSale = async (opts: {
      price: number;
      method?: 'CASH' | 'QRIS';
      redeem?: boolean;
      received?: number;
    }) =>
      createSaleRoute(
        new NextRequest('http://localhost/api/sales', {
          method: 'POST',
          headers: cashierAHeaders,
          body: JSON.stringify({
            checkout_key: crypto.randomUUID(),
            total_amount: opts.price,
            discount: 0,
            payment_method: opts.method ?? 'CASH',
            payment_received: opts.received ?? opts.price,
            change_given: 0,
            customer_id: customerId,
            redeem_loyalty_reward: Boolean(opts.redeem),
            items: [
              {
                is_manual: true,
                custom_name: 'Kopi Susu',
                quantity: 1,
                unit_price: opts.price,
                subtotal: opts.price,
              },
            ],
          }),
        })
      );

    const sale1 = await makeManualSale({ price: 10000 });
    assert.equal(sale1.status, 201);
    assert.equal((await sale1.json()).loyalty.stamp_balance, 1);

    const sale2 = await makeManualSale({ price: 10000 });
    assert.equal(sale2.status, 201);
    assert.equal((await sale2.json()).loyalty.stamp_balance, 2);

    // 3rd sale redeems 2 stamps for Rp 3.000 discount (payable = 7.000)
    const sale3 = await makeManualSale({ price: 10000, redeem: true, received: 7000 });
    assert.equal(sale3.status, 201);
    const sale3Json = await sale3.json();
    assert.equal(sale3Json.loyalty.stamps_redeemed, 2);
    assert.equal(sale3Json.loyalty.reward_discount, 3000);
    assert.equal(sale3Json.loyalty.stamps_earned, 0);
    assert.equal(sale3Json.loyalty.stamp_balance, 0);
    assert.equal(sale3Json.total_amount, 7000);

    // 4th sale (pending QRIS) earns 1 stamp, then cancel restores stamp balance to 0 via void_reversal
    const sale4 = await makeManualSale({ price: 10000, method: 'QRIS', received: 10000 });
    assert.equal(sale4.status, 201);
    const sale4Json = await sale4.json();
    assert.equal(sale4Json.status, 'pending');
    assert.equal(sale4Json.loyalty.stamp_balance, 1);

    const cancelRes = await cancelSaleRoute(
      new NextRequest('http://localhost/api/sales/cancel', {
        method: 'POST',
        headers: cashierAHeaders,
        body: JSON.stringify({ saleId: sale4Json.saleId }),
      })
    );
    assert.equal(cancelRes.status, 200);

    const detailRes = await getCustomerDetailRoute(
      new NextRequest(`http://localhost/api/customers/${customerId}`, { headers: ownerAHeaders }),
      { params: Promise.resolve({ id: customerId }) }
    );
    assert.equal(detailRes.status, 200);
    const detailJson = await detailRes.json();
    assert.equal(detailJson.customer.stamp_balance, 0);
    assert.ok(detailJson.ledger.some((l: { entry_type: string }) => l.entry_type === 'void_reversal'));
    assert.ok(detailJson.ledger.some((l: { entry_type: string }) => l.entry_type === 'redeem'));
    assert.ok(detailJson.ledger.some((l: { entry_type: string }) => l.entry_type === 'earn'));

    // 4. OPEX RBAC, future-date rejection, Net Profit reduction, and Excel Sheet 4
    const today = jakartaDate();
    const futureExpRes = await createExpenseRoute(
      new NextRequest('http://localhost/api/expenses', {
        method: 'POST',
        headers: ownerAHeaders,
        body: JSON.stringify({
          expense_date: '2099-01-01',
          category: 'listrik_air',
          description: 'Token masa depan',
          amount: 50000,
        }),
      })
    );
    assert.equal(futureExpRes.status, 400);

    const cashierExpRes = await createExpenseRoute(
      new NextRequest('http://localhost/api/expenses', {
        method: 'POST',
        headers: cashierAHeaders,
        body: JSON.stringify({
          expense_date: today,
          category: 'listrik_air',
          description: 'Token kasir',
          amount: 50000,
        }),
      })
    );
    assert.equal(cashierExpRes.status, 403);

    const ownerExpRes = await createExpenseRoute(
      new NextRequest('http://localhost/api/expenses', {
        method: 'POST',
        headers: ownerAHeaders,
        body: JSON.stringify({
          expense_date: today,
          category: 'listrik_air',
          description: 'Token listrik Desember',
          amount: 5000,
          payment_source: 'cash',
        }),
      })
    );
    assert.equal(ownerExpRes.status, 201);

    // Completed sales revenue today = 10000 + 10000 + 7000 = 27000; COGS=0; OPEX=5000 => net_profit = 22000
    const pnlRes = await getNetProfitRoute(
      new NextRequest(`http://localhost/api/reports/net-profit?startDate=${today}&endDate=${today}`, {
        headers: ownerAHeaders,
      })
    );
    assert.equal(pnlRes.status, 200);
    const pnlJson = await pnlRes.json();
    assert.equal(pnlJson.gross_revenue, 27000);
    assert.equal(pnlJson.operating_expenses, 5000);
    assert.equal(pnlJson.operating_profit, 27000);
    assert.equal(pnlJson.net_profit, 22000);

    const finExportRes = await exportFinancialRoute(
      new NextRequest(`http://localhost/api/exports/financial?startDate=${today}&endDate=${today}`, {
        headers: ownerAHeaders,
      })
    );
    assert.equal(finExportRes.status, 200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(await finExportRes.arrayBuffer()) as unknown as Parameters<ExcelJS.Xlsx['load']>[0]);
    const opexSheet = wb.getWorksheet('Rincian Biaya Operasional');
    assert.ok(opexSheet, 'Financial workbook must contain Rincian Biaya Operasional sheet');
    assert.equal(opexSheet.getRow(5).getCell(4).value, 'Token listrik Desember');

    // 5. Cross-tenant RLS isolation: Owner B sees zero rows from Tenant A
    const custBRes = await getCustomersRoute(
      new NextRequest('http://localhost/api/customers', { headers: ownerBHeaders })
    );
    assert.equal(custBRes.status, 200);
    assert.equal((await custBRes.json()).items.length, 0);

    const custBDetailRes = await getCustomerDetailRoute(
      new NextRequest(`http://localhost/api/customers/${customerId}`, { headers: ownerBHeaders }),
      { params: Promise.resolve({ id: customerId }) }
    );
    assert.equal(custBDetailRes.status, 404);

    const expBRes = await getExpensesRoute(
      new NextRequest(`http://localhost/api/expenses?startDate=${today}&endDate=${today}`, { headers: ownerBHeaders })
    );
    assert.equal(expBRes.status, 200);
    assert.equal((await expBRes.json()).items.length, 0);
  } finally {
    db.query = originalQuery;
    db.connect = originalConnect;
    await pg.close();
  }
});
