import * as crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAuth } from '@/lib/rbac';
import { withTenantRead } from '@/lib/transaction';
import { enforceRateLimit } from '@/lib/rate-limiter';
import { logAudit, getClientIp, getUserAgent } from '@/lib/audit-logger';
import { apiError } from '@/lib/api/response';

const RESEND_API_URL = 'https://api.resend.com/emails';
const EMAIL_REQUEST_TIMEOUT_MS = 8_000;
const DEFAULT_SUPPORT_EMAIL = 'support@fahinex.com';

const CATEGORY_LABELS = {
  bug: 'Kendala / Bug Aplikasi',
  billing: 'Langganan & Pembayaran',
  account: 'Akun & Hak Akses',
  feature: 'Saran Pengembangan',
  other: 'Pertanyaan Umum',
} as const;

const supportReportSchema = z.object({
  category: z.enum(['bug', 'billing', 'account', 'feature', 'other']).default('bug'),
  subject: z.string().trim().min(3, 'Subjek minimal 3 karakter.').max(140, 'Subjek maksimal 140 karakter.'),
  message: z.string().trim().min(10, 'Detail laporan minimal 10 karakter.').max(2500, 'Detail laporan maksimal 2.500 karakter.'),
  contact_email: z
    .string()
    .trim()
    .max(160)
    .refine(val => val === '' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val), {
      message: 'Format email balasan tidak valid.',
    })
    .optional()
    .default(''),
  page_context: z.string().trim().max(200).optional().default(''),
});

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function generateTicketRef(now: Date = new Date()): string {
  const datePart = now.toISOString().slice(0, 10).replace(/-/g, '');
  const randPart = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `SUP-${datePart}-${randPart}`;
}

async function sendSupportEmailIfConfigured(params: {
  ticketRef: string;
  categoryLabel: string;
  subject: string;
  message: string;
  contactEmail: string;
  pageContext: string;
  storeName: string;
  outletName: string;
  userName: string;
  userRole: string;
  tenantId: string;
}): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.EMAIL_FROM?.trim();
  const to =
    process.env.SUPPORT_EMAIL?.trim() ||
    process.env.NEXT_PUBLIC_SUPPORT_EMAIL?.trim() ||
    DEFAULT_SUPPORT_EMAIL;

  if (!apiKey || !from || !to) {
    return false;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), EMAIL_REQUEST_TIMEOUT_MS);

  const plainLines = [
    `Tiket: ${params.ticketRef}`,
    `Kategori: ${params.categoryLabel}`,
    `Toko / Cabang: ${params.storeName} (${params.outletName})`,
    `Tenant ID: ${params.tenantId}`,
    `Pengirim: ${params.userName} [${params.userRole}]`,
    params.contactEmail ? `Email Balasan: ${params.contactEmail}` : null,
    params.pageContext ? `Halaman: ${params.pageContext}` : null,
    '',
    params.message,
  ].filter((line): line is string => line !== null);

  try {
    const response = await fetch(RESEND_API_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: [to],
        ...(params.contactEmail ? { reply_to: params.contactEmail } : {}),
        subject: `[${params.ticketRef}] ${params.categoryLabel}: ${params.subject}`,
        text: plainLines.join('\n'),
        html: [
          `<div style="font-family:system-ui,-apple-system,sans-serif;max-width:600px;margin:0 auto;padding:24px;color:#0f172a;">`,
          `<h2 style="margin:0 0 12px;font-size:18px;">Laporan Dukungan ${escapeHtml(params.ticketRef)}</h2>`,
          `<p style="margin:0 0 6px;font-size:13px;"><strong>Kategori:</strong> ${escapeHtml(params.categoryLabel)}</p>`,
          `<p style="margin:0 0 6px;font-size:13px;"><strong>Toko / Cabang:</strong> ${escapeHtml(params.storeName)} (${escapeHtml(params.outletName)})</p>`,
          `<p style="margin:0 0 6px;font-size:13px;"><strong>Pengirim:</strong> ${escapeHtml(params.userName)} (${escapeHtml(params.userRole)})</p>`,
          params.contactEmail
            ? `<p style="margin:0 0 6px;font-size:13px;"><strong>Email Balasan:</strong> ${escapeHtml(params.contactEmail)}</p>`
            : '',
          params.pageContext
            ? `<p style="margin:0 0 12px;font-size:13px;"><strong>Konteks:</strong> ${escapeHtml(params.pageContext)}</p>`
            : '',
          `<hr style="border:none;border-top:1px solid #e2e8f0;margin:16px 0;" />`,
          `<p style="margin:0;white-space:pre-wrap;font-size:14px;line-height:1.6;">${escapeHtml(params.message)}</p>`,
          `</div>`,
        ].join(''),
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      console.error(`Support report email delivery failed with HTTP ${response.status}.`);
      return false;
    }
    return true;
  } catch (err) {
    console.error('Support report email request error:', err instanceof Error ? err.message : err);
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * POST /api/support/report
 * Submits an in-app support or bug report, logs it permanently in `core.audit_logs`,
 * and dispatches an email notification through Resend when `RESEND_API_KEY` & `EMAIL_FROM` are configured.
 */
export async function POST(req: Request) {
  const { errorResponse, userId, userRole, tenantContext } = requireAuth(req);
  if (errorResponse) return errorResponse;

  const rateLimited = enforceRateLimit(req, 'API_WRITE', '/api/support/report');
  if (rateLimited) return rateLimited;

  try {
    const body = await req.json();
    const parsed = supportReportSchema.safeParse(body);
    if (!parsed.success) {
      return apiError(
        'validation_error',
        parsed.error.issues[0]?.message || 'Data laporan dukungan tidak valid.',
        400
      );
    }

    const { category, subject, message, contact_email, page_context } = parsed.data;
    const ticketRef = generateTicketRef();
    const categoryLabel = CATEGORY_LABELS[category];

    let storeName = 'Toko';
    let outletName = 'Outlet Utama';
    let userName: string = userRole;

    try {
      const ctxInfo = await withTenantRead(tenantContext, async client => {
        const res = await client.query<{
          tenant_name: string | null;
          outlet_name: string | null;
          full_name: string | null;
        }>(
          `SELECT
             (SELECT name FROM core.tenants WHERE id = $1 LIMIT 1) AS tenant_name,
             (SELECT name FROM core.outlets WHERE id = $2 LIMIT 1) AS outlet_name,
             (SELECT full_name FROM core.users WHERE id = $3 LIMIT 1) AS full_name`,
          [tenantContext.tenantId, tenantContext.outletId, userId]
        );
        return res.rows[0] ?? null;
      });
      if (ctxInfo?.tenant_name) storeName = ctxInfo.tenant_name;
      if (ctxInfo?.outlet_name) outletName = ctxInfo.outlet_name;
      if (ctxInfo?.full_name) userName = ctxInfo.full_name;
    } catch {
      // Non-fatal context lookup fallback
    }

    const emailSent = await sendSupportEmailIfConfigured({
      ticketRef,
      categoryLabel,
      subject,
      message,
      contactEmail: contact_email,
      pageContext: page_context,
      storeName,
      outletName,
      userName,
      userRole,
      tenantId: tenantContext.tenantId,
    });

    const deliveredVia = emailSent ? 'email' : 'recorded';

    await logAudit({
      tenant_id: tenantContext.tenantId,
      user_id: userId,
      action: 'support_report_submitted',
      resource_type: 'support_ticket',
      resource_id: ticketRef,
      ip_address: getClientIp(req),
      user_agent: getUserAgent(req),
      status: 'success',
      metadata: {
        ticket_ref: ticketRef,
        category,
        subject,
        message,
        contact_email: contact_email || null,
        page_context: page_context || null,
        delivered_via: deliveredVia,
        outlet_id: tenantContext.outletId,
      },
    });

    return NextResponse.json({
      ok: true,
      ticket_ref: ticketRef,
      delivered_via: deliveredVia,
      message: emailSent
        ? `Laporan berhasil dikirim ke tim Fahinex dengan nomor tiket ${ticketRef}.`
        : `Laporan tersimpan dengan nomor tiket ${ticketRef}. Tim Fahinex akan meninjau tiket Anda.`,
    });
  } catch (err) {
    console.error('support report POST error:', err);
    return apiError('internal_error', 'Gagal mengirim laporan dukungan.', 500);
  }
}
