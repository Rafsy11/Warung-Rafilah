import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

async function readRepoFile(relativePath: string): Promise<string> {
  return readFile(path.join(REPO_ROOT, relativePath), 'utf8');
}

test('payment summary removes redundant Subtotal row while cart table keeps line-item Subtotal (Opsi A)', async () => {
  const paymentPanel = await readRepoFile('app/components/pos/PaymentPanel.tsx');
  const paymentTotalsMatch = paymentPanel.match(/id="payment-totals-card"[\s\S]*?<\/section>/);
  assert.ok(paymentTotalsMatch, 'PaymentPanel must contain #payment-totals-card');
  assert.doesNotMatch(paymentTotalsMatch[0], />Subtotal</, 'PaymentPanel totals card must not show redundant Subtotal row');
  assert.match(paymentTotalsMatch[0], /Total bayar/);

  const cartTable = await readRepoFile('app/components/pos/CartTable.tsx');
  assert.match(cartTable, />Subtotal</, 'CartTable must keep line-item Subtotal column header');

  const offlineHtml = await readRepoFile('desktop/ui/pos.html');
  assert.doesNotMatch(offlineHtml, /id="summary-subtotal-row"/, 'Offline pos.html must remove #summary-subtotal-row');
  assert.match(offlineHtml, /col-subtotal-head[\s\S]*?>Subtotal</, 'Offline pos.html must keep cart table Subtotal column');

  const offlineJs = await readRepoFile('desktop/ui/pos-app.js');
  assert.doesNotMatch(offlineJs, /summarySubtotalRow|el\.summarySubtotal/, 'Offline pos-app.js must not reference removed subtotal DOM nodes');
});

test('cart decrement button stays enabled at qty=1 and deletes item across online and offline UI', async () => {
  const cartTable = await readRepoFile('app/components/pos/CartTable.tsx');
  assert.doesNotMatch(cartTable, /aria-disabled=\{isAtMin\}/, 'CartTable must not aria-disable minus button at qty=1');
  assert.doesNotMatch(cartTable, /if \(!isAtMin\) onChangeQty/, 'CartTable must invoke onChangeQty(id, qty - 1) even at qty=1');
  assert.match(cartTable, /Kurangi ke 0 \(hapus dari keranjang\)/);

  const offlineJs = await readRepoFile('desktop/ui/pos-app.js');
  assert.doesNotMatch(offlineJs, /if \(isAtMin\) decBtn\.setAttribute\('aria-disabled'/, 'Offline desktop row must not aria-disable minus button at qty=1');
  assert.doesNotMatch(offlineJs, /if \(!isAtMin\) updateCartItemQty/, 'Offline desktop row must call updateCartItemQty even at qty=1');
  assert.match(offlineJs, /var mStepper = document\.createElement\('div'\);/, 'Offline mobile card must expose qty stepper with minus removal');

  const offlineCss = await readRepoFile('desktop/ui/pos.css');
  assert.match(offlineCss, /\.qty-step-btn\.is-remove:hover/);
});

test('loyalty stamp program is optional inside Pengaturan and synced across Admin & Kasir', async () => {
  const settingsTab = await readRepoFile('app/components/pos/admin/StoreSettingsTab.tsx');
  assert.match(settingsTab, /id="settings-loyalty-enabled"/);
  assert.match(settingsTab, /\/api\/loyalty\/settings/);
  assert.match(settingsTab, /LOYALTY_SETTINGS_EVENT/);
  assert.match(settingsTab, /isLoyaltyDirty/);

  const loyaltyTab = await readRepoFile('app/components/pos/admin/LoyaltyMembersTab.tsx');
  assert.match(loyaltyTab, /LOYALTY_SETTINGS_EVENT/);

  const adminWorkspace = await readRepoFile('app/components/pos/AdminWorkspace.tsx');
  assert.match(adminWorkspace, /loyaltyEnabled\s*\?/);
  assert.match(adminWorkspace, /activeTab === 'loyalty' && loyaltyEnabled/);
  assert.match(adminWorkspace, /LOYALTY_SETTINGS_EVENT/);

  const picker = await readRepoFile('app/components/pos/LoyaltyCustomerPicker.tsx');
  assert.match(picker, /if \(!program\.enabled\) return;\s*const onKeyDown/);

  const page = await readRepoFile('app/app/page.tsx');
  assert.match(page, /LOYALTY_SETTINGS_EVENT/);
  assert.match(page, /if \(!detail\.enabled\)/);
});

test('online and offline toast layouts wrap action under bounded scrollable body', async () => {
  const toastTsx = await readRepoFile('app/components/ui/toast.tsx');
  assert.match(toastTsx, /className="shadcn-toast-main"/);

  const globalsCss = await readRepoFile('app/app/globals.css');
  assert.match(globalsCss, /\.shadcn-toast-main\s*\{/);
  assert.match(globalsCss, /max-block-size:\s*min\(14rem,\s*45dvh\)/);
  assert.match(globalsCss, /max-block-size:\s*min\(8\.5rem,\s*26dvh\)/);
  assert.match(globalsCss, /\[data-slot="toast-title"\]\s*\{[^}]*flex-shrink:\s*0/);
  assert.match(globalsCss, /-webkit-line-clamp:\s*2/);

  const offlineCss = await readRepoFile('desktop/ui/pos.css');
  assert.match(offlineCss, /\.shadcn-toast-main\s*\{/);
  assert.match(offlineCss, /max-block-size:\s*min\(14rem,\s*45dvh\)/);
  assert.match(offlineCss, /max-block-size:\s*min\(8\.5rem,\s*26dvh\)/);
  assert.match(offlineCss, /\[data-slot="toast-title"\]\s*\{[^}]*flex-shrink:\s*0/);
  assert.match(offlineCss, /-webkit-line-clamp:\s*2/);

  const offlineEngine = await readRepoFile('desktop/ui/toast-engine.js');
  assert.match(offlineEngine, /main\.className = 'shadcn-toast-main'/);
  assert.match(offlineEngine, /syncPopoverState\(\);\s*if \(cardEl\)/);
});
