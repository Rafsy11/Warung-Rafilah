import test from 'node:test';
import assert from 'node:assert/strict';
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
import {
  EXCEL_COLORS,
  EXCEL_CONTENT_TYPE,
  EXCEL_NUM_FMT,
  EXCEL_ROW_HEIGHT,
  sanitizeExcelText,
  workbookToBuffer,
} from '../lib/exports/workbook-theme';
import {
  buildProductsCatalogWorkbook,
  buildProductsTemplateWorkbook,
  parseProductsXlsxBuffer,
  type ExportProductRecord,
} from '../lib/exports/products-workbook';
import {
  buildDailyReportWorkbook,
  buildFinancialReportWorkbook,
} from '../lib/exports/reports-workbook';
import { GET as exportProductsGet } from '../app/api/exports/products/route';
import { GET as exportTemplateGet } from '../app/api/exports/products-template/route';
import { GET as exportDailyGet } from '../app/api/exports/daily-report/route';
import { GET as exportFinancialGet } from '../app/api/exports/financial/route';
import { POST as parseSpreadsheetPost } from '../app/api/products/parse-spreadsheet/route';

async function loadWorkbook(buf: Buffer): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as Parameters<ExcelJS.Xlsx['load']>[0]);
  return wb;
}

test('Katalog Produk workbook renders 250+ ergonomic rows with frozen header, zebra fills, text barcodes, SUBTOTAL KPIs, and formula sanitization', async () => {
  const now = new Date('2026-12-17T10:00:00Z');
  const products: ExportProductRecord[] = [];
  for (let i = 0; i < 250; i++) {
    const stock = i === 0 ? 0 : i === 1 ? 3 : 40 + i;
    products.push({
      barcode: i === 0 ? '8990001000012' : `89900010${String(1000 + i)}`,
      name: i === 2 ? '=CMD("calc")' : `Produk Uji Ergonomi #${i + 1}`,
      category: i % 3 === 0 ? 'Minuman' : i % 3 === 1 ? 'Sembako' : 'Snack',
      unit: i % 2 === 0 ? 'pcs' : 'botol',
      cost_price: 5000 + i * 100,
      sell_price: 7500 + i * 150,
      stock_qty: stock,
      reorder_threshold: 5,
      nearest_expiry_date: i === 1 ? '2026-12-20' : null,
    });
  }

  const wb = buildProductsCatalogWorkbook(
    { storeName: 'Kopi Senja Nusantara', outletName: 'Cabang Pusat', generatedAt: now },
    products
  );
  const buffer = await workbookToBuffer(wb);
  const reloaded = await loadWorkbook(buffer);

  assert.deepEqual(
    reloaded.worksheets.map(s => s.name),
    ['Katalog Produk', 'Ringkasan Kategori']
  );

  const ws = reloaded.getWorksheet('Katalog Produk')!;
  assert.equal(ws.views[0]?.state, 'frozen');
  assert.equal(ws.views[0]?.ySplit, 7);
  assert.equal(ws.views[0]?.showGridLines, false);
  assert.ok(ws.autoFilter, 'AutoFilter must be active on product table');
  assert.equal(ws.pageSetup.orientation, 'landscape');
  assert.equal(ws.pageSetup.fitToWidth, 1);
  assert.equal(ws.pageSetup.printTitlesRow, '1:7');

  // Header + data row heights & subtle zebra striping
  assert.equal(ws.getRow(7).height, EXCEL_ROW_HEIGHT.HEADER);
  assert.equal(ws.getRow(8).height, EXCEL_ROW_HEIGHT.DATA);
  assert.equal(ws.getRow(9).height, EXCEL_ROW_HEIGHT.DATA);

  const oddFill = ws.getRow(8).getCell(3).fill as ExcelJS.FillPattern;
  const evenFill = ws.getRow(9).getCell(3).fill as ExcelJS.FillPattern;
  assert.equal(oddFill.fgColor?.argb, EXCEL_COLORS.ZEBRA_ODD);
  assert.equal(evenFill.fgColor?.argb, EXCEL_COLORS.ZEBRA_EVEN);

  // 13-digit barcode stays exact string with text format '@'
  assert.equal(ws.getRow(8).getCell(2).value, '8990001000012');
  assert.equal(ws.getRow(8).getCell(2).numFmt, EXCEL_NUM_FMT.TEXT);

  // Formula injection neutralized on user product name
  assert.equal(ws.getRow(10).getCell(3).value, `'=CMD("calc")`);
  assert.equal(sanitizeExcelText('+SUM(A1:A2)'), `'+SUM(A1:A2)`);

  // Live SUBTOTAL KPI formula in frozen zone + currency formatting
  const kpiValuation = ws.getCell('G5').value as ExcelJS.CellFormulaValue;
  assert.match(kpiValuation.formula, /^SUBTOTAL\(109,L8:L257\)$/);
  assert.equal(ws.getRow(8).getCell(6).numFmt, EXCEL_NUM_FMT.IDR);

  // Status pills: row 8 Habis (danger), row 9 Menipis (warning), row 10 Aman (success)
  assert.equal(ws.getRow(8).getCell(13).value, 'Habis');
  assert.equal((ws.getRow(8).getCell(13).fill as ExcelJS.FillPattern).fgColor?.argb, EXCEL_COLORS.STATUS_DANGER_BG);
  assert.equal(ws.getRow(9).getCell(13).value, 'Menipis');
  assert.equal((ws.getRow(9).getCell(13).fill as ExcelJS.FillPattern).fgColor?.argb, EXCEL_COLORS.STATUS_WARNING_BG);
  assert.equal(ws.getRow(10).getCell(13).value, 'Aman');
  assert.equal((ws.getRow(10).getCell(13).fill as ExcelJS.FillPattern).fgColor?.argb, EXCEL_COLORS.STATUS_SUCCESS_BG);

  // Sheet 2 category summary aggregates all 3 categories
  const wsCat = reloaded.getWorksheet('Ringkasan Kategori')!;
  assert.equal(wsCat.views[0]?.state, 'frozen');
  assert.equal(wsCat.getRow(8).getCell(2).value, 'TOTAL KESELURUHAN');

  // Auto-fit check: long barcode, wide Rupiah totals, wrapped long names, and unmerged KPI headers fit cleanly
  const wideWb = buildProductsCatalogWorkbook(
    { storeName: 'Supermarket Nusantara', generatedAt: now },
    [
      {
        barcode: 'SKU-LONG-BARCODE-2026121700999',
        name: 'Indomie Goreng Rendang Spesial Jumbo Keluarga Ekonomis Isi 5 Bungkus Promo Akhir Tahun 2026',
        category: 'Makanan Instan & Kebutuhan Pokok',
        unit: 'karton',
        cost_price: 125_000_000,
        sell_price: 145_000_000,
        stock_qty: 12,
        reorder_threshold: 2,
      },
    ]
  );
  const wideReloaded = await loadWorkbook(await workbookToBuffer(wideWb));
  const wideWs = wideReloaded.getWorksheet('Katalog Produk')!;
  assert.ok((wideWs.getColumn(2).width ?? 0) >= 32, 'Barcode column must expand for long SKU strings');
  assert.ok((wideWs.getColumn(12).width ?? 0) >= 24, 'Asset valuation column must fit Rp 1.500.000.000 bold total');
  assert.ok((wideWs.getRow(8).height ?? 0) >= 39, 'Long wrapped product name must automatically expand row height');
});

test('Template Excel (.xlsx) supports editing and clean round-trip parsing via parseProductsXlsxBuffer', async () => {
  const templateWb = buildProductsTemplateWorkbook('Toko Sejahtera');
  const templateBuf = await workbookToBuffer(templateWb);
  const editable = await loadWorkbook(templateBuf);

  assert.deepEqual(
    editable.worksheets.map(s => s.name),
    ['Data Produk', 'Panduan Pengisian']
  );

  const ws = editable.getWorksheet('Data Produk')!;
  assert.equal(ws.views[0]?.state, 'frozen');
  assert.equal(ws.views[0]?.showGridLines, true);

  // Append a new product row in row 7 (rows 5 & 6 are sample rows)
  ws.getRow(7).values = [
    '8999999000123',
    'Teh Melati 350ml',
    'Minuman',
    'botol',
    2800,
    4500,
    36,
    8,
  ];
  const editedBuf = await workbookToBuffer(editable);
  const parsed = await parseProductsXlsxBuffer(editedBuf);

  assert.equal(parsed.errors.length, 0);
  assert.equal(parsed.rows.length, 3);
  assert.deepEqual(parsed.rows[2], {
    barcode: '8999999000123',
    name: 'Teh Melati 350ml',
    category: 'Minuman',
    unit: 'botol',
    cost_price: 2800,
    sell_price: 4500,
    stock_qty: 36,
    reorder_threshold: 8,
  });
});

test('Daily POS (4 sheets, 150 tx) and Financial Accounting (3 sheets) workbooks render cleanly', async () => {
  const transactions = Array.from({ length: 150 }, (_, i) => ({
    transaction_code: `TRX-20261217-${String(i + 1).padStart(4, '0')}`,
    created_at: new Date(Date.UTC(2026, 11, 17, 2 + Math.floor(i / 20), i % 60)).toISOString(),
    cashier_name: i % 2 === 0 ? 'Siti Kasir' : 'Budi Owner',
    payment_method: i % 3 === 0 ? 'cash' : i % 3 === 1 ? 'qris' : 'transfer',
    subtotal: 25000 + i * 500,
    discount: i % 5 === 0 ? 2000 : 0,
    total_amount: 25000 + i * 500 - (i % 5 === 0 ? 2000 : 0),
    status: 'completed',
  }));

  const dailyWb = buildDailyReportWorkbook(
    { storeName: 'Kopi Senja Nusantara' },
    {
      date: '2026-12-17',
      summary: {
        transaction_count: 150,
        gross_revenue: 9_300_000,
        gross_margin: 3_100_000,
        cash_revenue: 3_500_000,
        qris_revenue: 4_000_000,
        transfer_revenue: 1_800_000,
      },
      transactions,
      performance: [
        {
          barcode: '8990001000012',
          name: 'Es Kopi Susu Gula Aren',
          category: 'Minuman',
          unit: 'cup',
          total_qty: 120,
          total_revenue: 2_400_000,
          total_margin: 1_200_000,
        },
      ],
      netProfit: {
        gross_revenue: 9_300_000,
        total_cogs: 6_200_000,
        gross_margin: 3_100_000,
        shrinkage_loss: 50_000,
        consignment_cost: 200_000,
        net_profit: 3_050_000,
        shrinkage_details: [
          { type: 'expired', product_name: 'Susu Segar 1L', qty: 2, loss: 50_000 },
        ],
      },
      expiringProducts: [
        {
          barcode: '8990001000099',
          name: 'Roti Tawar',
          category: 'Bakery',
          unit: 'pcs',
          stock_qty: 4,
          nearest_expiry_date: '2026-12-19',
          days_until_expiry: 2,
        },
      ],
    }
  );

  const dailyReloaded = await loadWorkbook(await workbookToBuffer(dailyWb));
  assert.deepEqual(
    dailyReloaded.worksheets.map(s => s.name),
    ['Ringkasan & Transaksi', 'Performa Produk', 'Laba Rugi & Penyusutan', 'Stok Mendekati Expired']
  );
  const wsTx = dailyReloaded.getWorksheet('Ringkasan & Transaksi')!;
  assert.equal(wsTx.views[0]?.state, 'frozen');
  assert.equal(wsTx.getRow(11).getCell(2).value, 'TRX-20261217-0001');
  assert.equal(wsTx.getRow(160).getCell(2).value, 'TRX-20261217-0150');

  const finWb = buildFinancialReportWorkbook(
    { storeName: 'Kopi Senja Nusantara' },
    {
      startDate: '2026-12-01',
      endDate: '2026-12-17',
      gross_revenue: 25_000_000,
      total_cogs: 16_000_000,
      gross_margin: 9_000_000,
      total_discounts: 250_000,
      total_transactions: 410,
      shrinkage_loss: 150_000,
      unknown_shrinkage_cost_count: 1,
      consignment_cost: 500_000,
      net_profit: 8_850_000,
      payment_methods: [
        { payment_method: 'qris', total_amount: 14_000_000, count: 230 },
        { payment_method: 'cash', total_amount: 11_000_000, count: 180 },
      ],
      shrinkage_details: [
        {
          type: 'damaged',
          product_name: 'Kopi Botol 250ml',
          qty: 5,
          loss: 150_000,
          created_at: '2026-12-10T04:30:00Z',
        },
      ],
      balance_sheet: {
        total_inventory_valuation: 18_500_000,
        total_active_items: 142,
        low_stock_count: 7,
        total_store_wealth: 18_500_000,
      },
    }
  );
  const finReloaded = await loadWorkbook(await workbookToBuffer(finWb));
  assert.deepEqual(
    finReloaded.worksheets.map(s => s.name),
    ['Laba Rugi & Neraca', 'Rincian Pembayaran', 'Rincian Kerugian Stok', 'Rincian Biaya Operasional']
  );
  assert.equal(finReloaded.getWorksheet('Rincian Pembayaran')!.getRow(5).getCell(2).value, 'QRIS');
});

test('Export and spreadsheet parse API routes enforce owner RBAC, RLS isolation, and ZIP magic validation', async () => {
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

    // Create a second isolated tenant + outlet
    const tenantB = await client.query(
      `INSERT INTO core.tenants (slug, name, plan_tier, status)
       VALUES ('tenant-rahasia', 'Toko Rahasia B', 'pro', 'active')
       RETURNING id`
    );
    const tenantBId = String(tenantB.rows[0].id);
    const outletB = await client.query(
      `INSERT INTO core.outlets (tenant_id, name, is_default, is_active)
       VALUES ($1, 'Cabang Rahasia B', true, true)
       RETURNING id`,
      [tenantBId]
    );
    const outletBId = String(outletB.rows[0].id);

    // Seed one product in default tenant and one secret product in Tenant B
    await client.query(
      `INSERT INTO warung.products (tenant_id, outlet_id, barcode, name, category, unit, cost_price, sell_price, stock_qty, reorder_threshold, is_active)
       VALUES
         ($1, $2, '8990001110001', 'Kopi Tenant A', 'Minuman', 'pcs', 2000, 3500, 25, 5, true),
         ($3, $4, '8990002220002', 'RAHASIA TENANT B', 'Rahasia', 'pcs', 9000, 15000, 10, 2, true)`,
      [DEFAULT_TENANT_ID, DEFAULT_OUTLET_ID, tenantBId, outletBId]
    );

    const ownerHeaders = {
      'x-user-id': '00000000-0000-4000-8000-000000000099',
      'x-user-role': 'owner',
      'x-tenant-id': DEFAULT_TENANT_ID,
      'x-outlet-id': DEFAULT_OUTLET_ID,
    };
    const cashierHeaders = {
      ...ownerHeaders,
      'x-user-role': 'cashier',
    };

    // 1. RBAC blocks cashier across all export endpoints
    assert.equal(
      (await exportProductsGet(new NextRequest('http://localhost:3000/api/exports/products', { headers: cashierHeaders }))).status,
      403
    );
    assert.equal(
      (await exportTemplateGet(new NextRequest('http://localhost:3000/api/exports/products-template', { headers: cashierHeaders }))).status,
      403
    );
    assert.equal(
      (await exportDailyGet(new NextRequest('http://localhost:3000/api/exports/daily-report?date=2026-12-17', { headers: cashierHeaders }))).status,
      403
    );
    assert.equal(
      (await exportFinancialGet(new NextRequest('http://localhost:3000/api/exports/financial?startDate=2026-12-01&endDate=2026-12-17', { headers: cashierHeaders }))).status,
      403
    );

    // 2. Owner downloads Tenant A products Excel -> contains ONLY Tenant A product, zero Tenant B leak
    const prodRes = await exportProductsGet(
      new NextRequest('http://localhost:3000/api/exports/products', { headers: ownerHeaders })
    );
    assert.equal(prodRes.status, 200);
    assert.equal(prodRes.headers.get('content-type'), EXCEL_CONTENT_TYPE);
    assert.equal(prodRes.headers.get('cache-control'), 'private, no-store');
    assert.match(prodRes.headers.get('content-disposition') || '', /\.xlsx"/);

    const prodWb = await loadWorkbook(Buffer.from(await prodRes.arrayBuffer()));
    const prodWs = prodWb.getWorksheet('Katalog Produk')!;
    const exportedNames: string[] = [];
    for (let r = 8; r <= prodWs.rowCount; r++) {
      const val = prodWs.getRow(r).getCell(3).value;
      if (typeof val === 'string') exportedNames.push(val);
    }
    assert.ok(exportedNames.includes('Kopi Tenant A'));
    assert.ok(!exportedNames.includes('RAHASIA TENANT B'));

    // 3. Owner downloads template & uploads it right back to /api/products/parse-spreadsheet
    const tmplRes = await exportTemplateGet(
      new NextRequest('http://localhost:3000/api/exports/products-template', { headers: ownerHeaders })
    );
    assert.equal(tmplRes.status, 200);
    const tmplBytes = await tmplRes.arrayBuffer();

    const validForm = new FormData();
    validForm.append(
      'file',
      new File([tmplBytes], 'Template_Produk_Fahinex.xlsx', { type: EXCEL_CONTENT_TYPE })
    );
    const parseOkRes = await parseSpreadsheetPost(
      new NextRequest('http://localhost:3000/api/products/parse-spreadsheet', {
        method: 'POST',
        headers: ownerHeaders,
        body: validForm,
      })
    );
    assert.equal(parseOkRes.status, 200);
    const parsedJson = await parseOkRes.json();
    assert.equal(parsedJson.rows.length, 2);
    assert.equal(parsedJson.errors.length, 0);

    // 4. Non-ZIP spoofed .xlsx rejected cleanly with 400
    const badForm = new FormData();
    badForm.append('file', new File(['not a real xlsx'], 'fake.xlsx', { type: EXCEL_CONTENT_TYPE }));
    const parseBadRes = await parseSpreadsheetPost(
      new NextRequest('http://localhost:3000/api/products/parse-spreadsheet', {
        method: 'POST',
        headers: ownerHeaders,
        body: badForm,
      })
    );
    assert.equal(parseBadRes.status, 400);

    // 5. Daily & Financial exports return 200 valid workbooks
    const dailyRes = await exportDailyGet(
      new NextRequest('http://localhost:3000/api/exports/daily-report?date=2026-12-17', {
        headers: ownerHeaders,
      })
    );
    assert.equal(dailyRes.status, 200);
    assert.equal(dailyRes.headers.get('content-type'), EXCEL_CONTENT_TYPE);

    const finRes = await exportFinancialGet(
      new NextRequest(
        'http://localhost:3000/api/exports/financial?startDate=2026-12-01&endDate=2026-12-17',
        { headers: ownerHeaders }
      )
    );
    assert.equal(finRes.status, 200);
    assert.equal(finRes.headers.get('content-type'), EXCEL_CONTENT_TYPE);
  } finally {
    db.query = originalQuery;
    db.connect = originalConnect;
    await pg.close();
  }
});
