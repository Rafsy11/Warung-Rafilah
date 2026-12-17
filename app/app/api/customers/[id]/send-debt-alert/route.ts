import { NextRequest, NextResponse } from 'next/server';
import { requireRole, resolveTenantContext } from '@/lib/rbac';
import { tenantQuery } from '@/lib/transaction';
import { enforceRateLimit } from '@/lib/rate-limiter';
import { getStoreSettings } from '@/lib/store-settings';
import { apiError, parseUuidParam } from '@/lib/api/response';

const WEBHOOK_TIMEOUT_MS = 5_000;

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const forbidden = requireRole(req, ['owner', 'cashier']);
  if (forbidden) return forbidden;

  const tenantRes = resolveTenantContext(req);
  if (!tenantRes.ok) return tenantRes.errorResponse;
  const tenantCtx = tenantRes.context;

  const rateLimited = enforceRateLimit(req, 'WEBHOOK', '/api/customers/send-debt-alert');
  if (rateLimited) return rateLimited;

  const { id: rawId } = await params;
  const id = parseUuidParam(rawId);
  if (!id) {
    return apiError('invalid_uuid', 'Format ID pelanggan tidak valid.', 400);
  }

  try {
    const { type, amount } = await req.json();
    const alertType = type === 'new_debt' ? 'new_debt' : 'reminder';
    const amountNum = Number(amount || 0);

    const { rows } = await tenantQuery(
      tenantCtx,
      `SELECT name, phone, current_debt, credit_limit
       FROM warung.customers
       WHERE id = $1 AND is_active = true`,
      [id],
      { readOnly: true }
    );

    if (rows.length === 0) {
      return apiError('not_found', 'Pelanggan tidak ditemukan atau tidak aktif.', 404);
    }

    const customer = rows[0];
    if (!customer.phone || customer.phone.trim() === '') {
      return apiError('bad_request', 'Pelanggan tidak memiliki nomor telepon terdaftar.', 400);
    }

    const webhookUrl = process.env.N8N_DEBT_ALERT_WEBHOOK_URL;
    if (!webhookUrl) {
      return apiError('webhook_not_configured', 'Webhook notifikasi piutang (N8N_DEBT_ALERT_WEBHOOK_URL) belum dikonfigurasi.', 503);
    }

    const storeSettings = await getStoreSettings(tenantCtx);
    const n8nRes = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        store_name: storeSettings.store_name,
        store_phone: storeSettings.store_phone,
        name: customer.name,
        phone: customer.phone,
        current_debt: customer.current_debt,
        credit_limit: customer.credit_limit,
        amount: amountNum,
        type: alertType,
      }),
      signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
    });

    if (!n8nRes.ok) {
      console.warn(`n8n webhook returned status ${n8nRes.status}`);
      return NextResponse.json(
        {
          success: false,
          warning: 'Gagal mengirim sinyal ke n8n. Pastikan kontainer n8n aktif dan workflow terpasang.',
        },
        { status: 502 }
      );
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('send-debt-alert POST error:', err);
    return apiError('internal_error', 'Gagal mengirim notifikasi piutang.', 500);
  }
}
