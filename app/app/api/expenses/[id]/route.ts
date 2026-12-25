import { NextRequest, NextResponse } from 'next/server';
import { requireAuth, requireRole } from '@/lib/rbac';
import { enforceRateLimit } from '@/lib/rate-limiter';
import { withTenantTransaction } from '@/lib/transaction';
import { apiError, parseUuidParam } from '@/lib/api/response';
import { logAudit, getClientIp, getUserAgent } from '@/lib/audit-logger';

/**
 * DELETE /api/expenses/[id]
 * Removes an operational expense entry for the active outlet (owner-only).
 */
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { errorResponse, userId, tenantContext } = requireAuth(req);
  if (errorResponse) return errorResponse;

  const forbidden = requireRole(req, ['owner']);
  if (forbidden) return forbidden;

  const rateLimited = enforceRateLimit(req, 'API_WRITE', '/api/expenses/[id]');
  if (rateLimited) return rateLimited;

  const { id: rawId } = await params;
  const id = parseUuidParam(rawId);
  if (!id) {
    return apiError('invalid_uuid', 'ID pengeluaran tidak valid.', 400);
  }

  try {
    const outcome = await withTenantTransaction(tenantContext, async client => {
      const existing = await client.query<{
        id: string;
        category: string;
        description: string;
        amount: number;
        session_id: string | null;
        session_status: string | null;
      }>(
        `SELECT e.id, e.category, e.description, e.amount::float AS amount,
                e.session_id, cs.status AS session_status
         FROM warung.operational_expenses e
         LEFT JOIN warung.cashier_sessions cs ON cs.id = e.session_id
         WHERE e.id = $1
         FOR UPDATE OF e`,
        [id]
      );

      if (existing.rows.length === 0) {
        return { kind: 'not_found' as const };
      }
      if (existing.rows[0].session_status === 'closed') {
        return { kind: 'shift_closed' as const };
      }

      const res = await client.query(
        `DELETE FROM warung.operational_expenses
         WHERE id = $1
         RETURNING id, category, description, amount::float AS amount`,
        [id]
      );
      return { kind: 'deleted' as const, deleted: res.rows[0] };
    });

    if (outcome.kind === 'not_found') {
      return apiError('not_found', 'Data pengeluaran tidak ditemukan.', 404);
    }
    if (outcome.kind === 'shift_closed') {
      return apiError(
        'shift_already_closed',
        'Pengeluaran tunai ini sudah masuk rekonsiliasi shift yang ditutup dan tidak dapat dihapus.',
        409
      );
    }

    const deleted = outcome.deleted;

    void logAudit({
      tenant_id: tenantContext.tenantId,
      user_id: userId,
      action: 'opex_delete',
      resource_type: 'operational_expense',
      resource_id: id,
      ip_address: getClientIp(req),
      user_agent: getUserAgent(req),
      status: 'success',
      metadata: { category: deleted.category, amount: deleted.amount },
    });

    return NextResponse.json({ success: true, id });
  } catch (err) {
    console.error('DELETE /api/expenses/[id] error:', err);
    return apiError('internal_error', 'Gagal menghapus pengeluaran operasional.', 500);
  }
}
