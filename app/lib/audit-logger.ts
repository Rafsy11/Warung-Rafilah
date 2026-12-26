import { db } from "./db";
import { isValidUuid } from "./tenant";

export type AuditAction =
  | "login_success"
  | "login_failed"
  | "logout"
  | "product_create"
  | "product_update"
  | "product_delete"
  | "sale_create"
  | "sale_cancel"
  | "sale_void"
  | "cash_movement_create"
  | "stock_adjust"
  | "float_adjust"
  | "transaction_create"
  | "transaction_manual_confirm"
  | "closing_perform"
  | "store_settings_update"
  | "staff_create"
  | "staff_update"
  | "products_csv_import"
  | "tenant_signup"
  | "outlet_create"
  | "outlet_update"
  | "outlet_switch"
  | "tenant_data_export"
  | "tenant_close_account"
  | "loyalty_customer_create"
  | "loyalty_customer_update"
  | "loyalty_customer_deactivate"
  | "loyalty_program_update"
  | "opex_create"
  | "opex_delete"
  | "password_reset_request"
  | "password_reset_complete"
  | "platform_tenant_update"
  | "platform_reset_link_created"
  | "plan_quota_blocked"
  | "desktop_grant_issued"
  | "desktop_grant_exchanged"
  | "desktop_grant_exchange_failed"
  | "warehouse_restock"
  | "warehouse_product_create"
  | "discount_proposal_create"
  | "discount_proposal_approve"
  | "discount_proposal_reject"
  | "session_revoked_single_device"
  | "logout_blocked_open_shift"
  | "support_report_submitted";

export interface AuditLogEntry {
  tenant_id?: string | null;
  user_id?: string;
  action: AuditAction;
  resource_type?: string;
  resource_id?: string;
  ip_address?: string;
  user_agent?: string;
  metadata?: Record<string, unknown>;
  status: "success" | "failed";
  error_message?: string;
}

/**
 * Records a non-blocking security/operational audit entry in `core.audit_logs`.
 *
 * @param entry - Structured audit log fields including optional tenant_id.
 * @example
 * await logAudit({ tenant_id, user_id, action: 'sale_create', status: 'success' });
 */
export async function logAudit(entry: AuditLogEntry): Promise<void> {
  try {
    const safeTenantId = isValidUuid(entry.tenant_id)
      ? entry.tenant_id.toLowerCase()
      : null;
    await db.query(
      `INSERT INTO core.audit_logs
       (tenant_id, user_id, action, resource_type, resource_id, ip_address, user_agent, metadata, status, error_message, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now())`,
      [
        safeTenantId,
        entry.user_id || null,
        entry.action,
        entry.resource_type || null,
        entry.resource_id || null,
        entry.ip_address || null,
        entry.user_agent || null,
        entry.metadata ? JSON.stringify(entry.metadata) : null,
        entry.status,
        entry.error_message || null,
      ],
    );
  } catch (error) {
    // Audit log failure must never block the primary request path
    console.error("Failed to write audit log:", error);
  }
}

/**
 * Extracts client IP when reverse proxy headers are explicitly trusted.
 */
export function getClientIp(request: Request): string {
  if (process.env.TRUST_CLOUDFLARE_HEADERS === "true") {
    const cfConnectingIp = request.headers.get("cf-connecting-ip")?.trim();
    if (cfConnectingIp) return cfConnectingIp;
  }
  if (process.env.TRUST_PROXY_HEADERS !== "true") return "unknown";
  const realIp = request.headers.get("x-real-ip")?.trim();
  const forwardedFor = request.headers.get("x-forwarded-for");

  return realIp || forwardedFor?.split(",")[0]?.trim() || "unknown";
}

/**
 * Extracts User-Agent header safely.
 */
export function getUserAgent(request: Request): string {
  return request.headers.get("user-agent") || "unknown";
}
