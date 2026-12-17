import { NextResponse } from 'next/server';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { z } from 'zod';
import { requireRole, resolveTenantContext } from '@/lib/rbac';
import { enforceRateLimit } from '@/lib/rate-limiter';
import { ensureCupsProxy } from '@/lib/print/proxy';
import { getStoreSettings } from '@/lib/store-settings';
import type { StoreSettings } from '@/lib/store-settings-types';
import { apiError, sanitizeEscPosText } from '@/lib/api/response';

const execFileAsync = promisify(execFile);
const LP_TIMEOUT_MS = 10_000;

const receiptPayloadSchema = z.object({
  type: z.literal('warung'),
  transaction_code: z.string().trim().min(1).max(64),
  cashier: z.string().trim().min(1).max(80),
  items: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(150),
        qty: z.number().finite().positive().max(100_000),
        unit_price: z.number().finite().min(0).max(1_000_000_000),
        subtotal: z.number().finite().min(0).max(10_000_000_000),
      })
    )
    .min(1)
    .max(200),
  total: z.number().finite().min(0).max(10_000_000_000),
  discount: z.number().finite().min(0).max(10_000_000_000).optional(),
  payment_method: z.enum(['CASH', 'QRIS', 'SPLIT', 'DEBT']),
  payment_received: z.number().finite().min(0).max(10_000_000_000),
  split_cash_amount: z.number().finite().min(0).max(10_000_000_000).optional(),
  split_qris_amount: z.number().finite().min(0).max(10_000_000_000).optional(),
  change: z.number().finite().min(0).max(10_000_000_000),
  timestamp: z.union([z.string(), z.date()]),
});

type ValidatedReceiptPayload = z.infer<typeof receiptPayloadSchema>;

function alignLeftRight(left: string, right: string, width = 32): string {
  const spacesNeeded = width - left.length - right.length;
  if (spacesNeeded <= 0) {
    return `${left} ${right}`;
  }
  return left + ' '.repeat(spacesNeeded) + right;
}

function wrapText(text: string, width = 32): string[] {
  if (!text) return [];
  const words = text.split(' ');
  const lines: string[] = [];
  let currentLine = '';

  for (const word of words) {
    if ((currentLine + (currentLine ? ' ' : '') + word).length <= width) {
      currentLine += (currentLine ? ' ' : '') + word;
    } else {
      if (currentLine) lines.push(currentLine);
      currentLine = word;
    }
  }
  if (currentLine) lines.push(currentLine);
  return lines;
}

function buildRawReceiptText(d: ValidatedReceiptPayload, store: StoreSettings): Buffer {
  const width = 32;
  const parts: Buffer[] = [];

  const storeName = sanitizeEscPosText(store.store_name, 64);
  const storeAddr = sanitizeEscPosText(store.store_address, 160);
  const storePhone = sanitizeEscPosText(store.store_phone, 40);
  const receiptFooter = sanitizeEscPosText(store.receipt_footer, 200);

  const addLine = (text: string) => {
    parts.push(Buffer.from(`${sanitizeEscPosText(text, 256)}\n`, 'utf-8'));
  };

  const alignCenter = () => parts.push(Buffer.from([0x1b, 0x61, 0x01]));
  const alignLeft = () => parts.push(Buffer.from([0x1b, 0x61, 0x00]));

  // Initialize printer
  parts.push(Buffer.from([0x1b, 0x40]));

  // Kick cash drawer on CASH or SPLIT
  const method = d.payment_method.toUpperCase();
  if (method === 'CASH' || method === 'SPLIT') {
    parts.push(Buffer.from([0x1b, 0x70, 0x00, 0x19, 0x19]));
  }

  // 1. Header
  alignCenter();
  addLine('='.repeat(width));
  addLine(storeName);

  for (const line of wrapText(storeAddr, width)) {
    addLine(line);
  }
  if (storePhone) {
    addLine(`Telp: ${storePhone}`);
  }
  addLine('='.repeat(width));

  // 2. Metadata
  alignLeft();
  const ts = new Date(d.timestamp);
  const safeTs = Number.isNaN(ts.getTime()) ? new Date() : ts;
  const dateStr = safeTs.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
  const timeStr = safeTs.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });

  addLine(alignLeftRight(`Tgl   : ${dateStr} ${timeStr}`, '', width));
  addLine(alignLeftRight(`Kasir : ${sanitizeEscPosText(d.cashier, 64)}`, '', width));
  addLine(alignLeftRight(`Struk : ${sanitizeEscPosText(d.transaction_code, 64)}`, '', width));
  addLine('-'.repeat(width));

  for (const item of d.items) {
    for (const nameLine of wrapText(sanitizeEscPosText(item.name, 120), width)) {
      addLine(nameLine);
    }
    const details = `  ${item.qty} x ${item.unit_price.toLocaleString('id-ID')}`;
    const subtotal = item.subtotal.toLocaleString('id-ID');
    addLine(alignLeftRight(details, subtotal, width));
  }
  addLine('-'.repeat(width));

  if (d.discount && d.discount > 0) {
    const subTotalVal = d.total + d.discount;
    addLine(alignLeftRight('Subtotal', subTotalVal.toLocaleString('id-ID'), width));
    addLine(alignLeftRight('Diskon', `-${d.discount.toLocaleString('id-ID')}`, width));
    addLine('-'.repeat(width));
  }

  addLine(alignLeftRight('TOTAL', `Rp ${d.total.toLocaleString('id-ID')}`, width));
  addLine('-'.repeat(width));

  if (method === 'SPLIT') {
    addLine(alignLeftRight('Bayar (GABUNGAN)', '', width));
    addLine(alignLeftRight('  - Tunai', (d.split_cash_amount || 0).toLocaleString('id-ID'), width));
    addLine(alignLeftRight('  - QRIS', (d.split_qris_amount || 0).toLocaleString('id-ID'), width));
    addLine(alignLeftRight('Kembali', d.change.toLocaleString('id-ID'), width));
  } else if (method === 'DEBT') {
    addLine(alignLeftRight('Bayar (BON)', '', width));
    if (d.payment_received > 0) {
      addLine(alignLeftRight('  - DP Tunai', d.payment_received.toLocaleString('id-ID'), width));
      addLine(alignLeftRight('  - Sisa Bon', Math.max(0, d.total - d.payment_received).toLocaleString('id-ID'), width));
    } else {
      addLine(alignLeftRight('  - Sisa Bon', d.total.toLocaleString('id-ID'), width));
    }
  } else {
    const isQrisOverpaid = method === 'QRIS' && (d.change > 0 || d.payment_received > d.total);
    const label = method === 'QRIS' ? 'Bayar (QRIS)' : 'Bayar (TUNAI)';
    const receivedVal =
      method === 'QRIS'
        ? isQrisOverpaid
          ? d.payment_received.toLocaleString('id-ID')
          : 'QRIS'
        : d.payment_received.toLocaleString('id-ID');
    addLine(alignLeftRight(label, receivedVal, width));
    if (method !== 'QRIS' || isQrisOverpaid) {
      const changeLabel = isQrisOverpaid ? 'Kembali (Tunai)' : 'Kembali';
      addLine(alignLeftRight(changeLabel, d.change.toLocaleString('id-ID'), width));
    }
  }

  // 3. Footer
  alignCenter();
  addLine('='.repeat(width));
  for (const footerLine of wrapText(receiptFooter, width)) {
    addLine(footerLine);
  }
  alignLeft();

  // Auto-cut (GS V 66 0)
  parts.push(Buffer.from([0x1d, 0x56, 0x42, 0x00]));

  return Buffer.concat(parts);
}

export async function POST(req: Request) {
  const forbidden = requireRole(req, ['owner', 'cashier']);
  if (forbidden) return forbidden;

  const tenantRes = resolveTenantContext(req);
  if (!tenantRes.ok) return tenantRes.errorResponse;
  const tenantCtx = tenantRes.context;

  const rateLimited = enforceRateLimit(req, 'API_WRITE', '/api/print');
  if (rateLimited) return rateLimited;

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return apiError('bad_request', 'Format payload cetak tidak valid.', 400);
  }

  const parsed = receiptPayloadSchema.safeParse(rawBody);
  if (!parsed.success) {
    return apiError('validation_error', parsed.error.issues[0]?.message || 'Data struk tidak valid.', 400);
  }

  ensureCupsProxy();

  const tempPath = path.join(os.tmpdir(), `fahinex-receipt-${randomUUID()}.bin`);
  try {
    const store = await getStoreSettings(tenantCtx);
    const buffer = buildRawReceiptText(parsed.data, store);

    await fs.writeFile(tempPath, buffer, { mode: 0o600 });
    await execFileAsync('lp', ['-o', 'raw', tempPath], {
      timeout: LP_TIMEOUT_MS,
      env: {
        ...process.env,
        CUPS_SERVER: '127.0.0.1:8631',
      },
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('API print error:', err);
    return apiError('print_failed', 'Gagal mencetak struk ke printer thermal.', 500);
  } finally {
    await fs.unlink(tempPath).catch(() => {});
  }
}
