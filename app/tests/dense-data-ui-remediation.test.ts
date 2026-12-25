import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

async function readRepoFile(relativePath: string): Promise<string> {
  return readFile(path.join(REPO_ROOT, relativePath), 'utf8');
}

test('auth username/email HTML pattern attributes compile cleanly under RegExp /v mode', async () => {
  for (const rel of [
    'app/components/auth/LoginFormView.tsx',
    'app/components/auth/ForgotPasswordFormView.tsx',
  ]) {
    const src = await readRepoFile(rel);
    const matches = [...src.matchAll(/pattern="([^"]+)"/g)];
    assert.ok(matches.length > 0, `${rel} must contain at least one pattern attribute`);
    for (const m of matches) {
      assert.doesNotThrow(
        () => new RegExp(`^(?:${m[1]})$`, 'v'),
        `${rel} pattern="${m[1]}" must compile cleanly under RegExp /v flag`
      );
    }
  }
});

test('reports Laba Produk uses unique composite keys and mobile stacked cards', async () => {
  const src = await readRepoFile('app/app/pos/reports/page.tsx');
  assert.doesNotMatch(src, /<tr\s+key=\{p\.barcode\}/, 'Laba Produk rows must not use bare p.barcode as React key');
  assert.match(src, /key=\{`\$\{p\.barcode\}-\$\{p\.name\}-\$\{idx\}`\}/);
  assert.match(src, /md:hidden flex flex-col/);
  assert.match(src, /hidden md:block responsive-table-region/);
});

test('stock-movements API supports limit, offset, type, and search pagination', async () => {
  const api = await readRepoFile('app/app/api/products/stock-movements/route.ts');
  assert.match(api, /DEFAULT_MOVEMENTS_LIMIT\s*=\s*50/);
  assert.match(api, /MAX_MOVEMENTS_LIMIT\s*=\s*100/);
  assert.match(api, /VALID_MOVEMENT_TYPES/);
  assert.match(api, /escapeLikePattern/);
  assert.match(api, /has_more:\s*offset\s*\+\s*rows\.length\s*<\s*total/);
  assert.match(api, /COUNT\(\*\)::int AS total/);

  const ui = await readRepoFile('app/components/pos/admin/StockAuditTabs.tsx');
  assert.match(ui, /stock-history-search/);
  assert.match(ui, /Filter tipe mutasi stok/);
  assert.match(ui, /HISTORY_PAGE_SIZE/);
  assert.match(ui, /Sebelumnya/);
  assert.match(ui, /Berikutnya/);
  assert.match(ui, /whitespace-nowrap/);
});

test('QuickPickPanel renders all categories with scroll arrows and progressive load-more', async () => {
  const src = await readRepoFile('app/components/pos/QuickPickPanel.tsx');
  assert.doesNotMatch(
    src,
    /localeCompare\(b,\s*'id-ID'\)\)\.slice\(0,\s*8\)/,
    'QuickPickPanel must not silently drop categories past index 8'
  );
  assert.match(src, /fahinex-tab-scroller--always-fade/);
  assert.match(src, /Geser kategori ke kiri/);
  assert.match(src, /Geser kategori ke kanan/);
  assert.match(src, /Tampilkan lebih banyak/);

  const css = await readRepoFile('app/app/pos-workspace.css');
  assert.match(css, /minmax\(min\(100%,\s*9\.75rem\),\s*1fr\)/);
  assert.match(css, /\.cart-toolbar-actions\s*\{\s*display:\s*grid;/);
});

test('global responsive-table-region enforces separate border collapse and sticky thead', async () => {
  const css = await readRepoFile('app/app/globals.css');
  assert.match(css, /\.responsive-table-region\s*>\s*table\s*\{[^}]*border-collapse:\s*separate;/);
  assert.match(css, /\.responsive-table-region\s*>\s*table\s*>\s*thead\s*th\s*\{[^}]*position:\s*sticky;/);
});

test('Admin dense tables eliminate overflow, add mobile cards, filters, and clean currency sign', async () => {
  const sessions = await readRepoFile('app/components/pos/admin/SessionsFloatTabs.tsx');
  assert.match(sessions, /md:hidden flex flex-col/);
  assert.match(sessions, /Kasir &amp; Shift/);
  assert.match(sessions, /whitespace-nowrap shrink-0/);

  const conversion = await readRepoFile('app/components/pos/admin/ProductConversionTab.tsx');
  assert.match(conversion, /xl:w-\[336px\]/);
  assert.doesNotMatch(conversion, /<th className="p-2\.5 text-center">Konversi cepat<\/th>/);
  assert.match(conversion, /<span>Pecah<\/span>/);

  const consignment = await readRepoFile('app/components/pos/admin/ConsignmentProcurementTabs.tsx');
  assert.match(consignment, /CONSIGNMENT_PAGE_SIZE\s*=\s*20/);
  assert.match(consignment, /Filter supplier konsinyasi/);
  assert.match(consignment, /Filter status setoran konsinyasi/);
  assert.match(consignment, /md:hidden flex flex-col/);

  const products = await readRepoFile('app/components/pos/admin/ProductManagementTab.tsx');
  assert.match(products, /Filter kategori produk/);
  assert.match(products, /Filter status produk/);
  assert.match(products, /Jumlah produk per halaman/);
  assert.match(products, /Stok: \{stockDisplay\}/);
  assert.match(products, /handleOpenTiersModal\(prod\)/);

  const accounting = await readRepoFile('app/components/pos/admin/FinancialAccountingTab.tsx');
  assert.match(accounting, /`-Rp \$\{Math\.abs\(rounded\)\.toLocaleString\('id-ID'\)\}`/);

  const admin = await readRepoFile('app/components/pos/AdminWorkspace.tsx');
  assert.match(admin, /id="btn-admin-mobile-menu"/);
  assert.match(admin, /id="admin-mobile-menu-dialog"/);

  const payment = await readRepoFile('app/components/pos/PaymentPanel.tsx');
  assert.doesNotMatch(payment, /min-w-0 truncate max-w-\[9rem\]/);

  const loyaltyPicker = await readRepoFile('app/components/pos/LoyaltyCustomerPicker.tsx');
  assert.match(loyaltyPicker, /pos-kbd-hint hidden sm:inline-block/);
});
