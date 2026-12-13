# Domain Glossary — Warung Rafilah POS

Canonical mapping between original TypeScript/SQL domain terms and Rust crate/module/type names. Every wave must reuse these exact names.

| Original Term (TS / SQL) | Meaning | Rust Crate / Module | Rust Type / Symbol |
| --- | --- | --- | --- |
| `UserRole` (`'owner' \| 'cashier' \| 'agent_operator'`) | RBAC actor role stored in `core.users.role` and JWT `role` claim | `types-rs` / `rbac-rs` | `UserRole` (`Owner`, `Cashier`, `AgentOperator`) |
| `pos_session` (`SESSION_COOKIE_NAME`) | HTTP-only HMAC-SHA256 JWT cookie backed by `core.sessions.token_hash` (SHA-256 hex) | `proxy-rs` / `app` | `SessionClaims`, `verify_token` |
| `core.audit_logs` / `AuditAction` / `AuditLogEntry` | Security & operational audit trail (fire-and-forget DB insert; never fails main request) | `audit-logger-rs` | `AuditAction`, `AuditLogEntry`, `log_audit` |
| `RateLimiter` / `RATE_LIMITS` (`LOGIN`, `API_GENERAL`, `API_WRITE`, `WEBHOOK`) | In-memory sliding-window limiter keyed by `<scope>:<user:id \| ip:addr>` returning `429` + `Retry-After` | `rate-limiter-rs` | `RateLimiter`, `RateLimitBucket`, `enforce_rate_limit` |
| `beginTransaction` (`pg_advisory_xact_lock(824731)`) | Global financial transaction serialization lock acquired after `BEGIN` and before row locks | `transaction-rs` / `db-rs` | `FINANCIAL_TX_LOCK_ID: i64 = 824731`, `begin_financial_tx` |
| `migrate` (`pg_advisory_lock(824730)`) | Migration runner lock, `warung.schema_migrations` ledger, defers `007_waha_debt_alert_workflow.sql` if `n8n.workflow_entity` absent | `scripts-rs` | `MIGRATION_LOCK_ID: i64 = 824730`, `run_migrations` |
| `assert-schema` | Read-only startup probe verifying `022_transaction_integrity.sql` exists in `warung.schema_migrations` | `scripts-rs` | `assert_schema` |
| `verify-upgrade` | Restore-DB upgrade integrity verifier (`^pos_restore_check_\d+_\d+$`), MD5-hashes every operational table across two `migrate` runs | `scripts-rs` | `verify_upgrade` |
| `reset-admin-pin` | Stdin PIN reset (8–64 chars) updating `core.users` (`username='admin'`) with bcrypt cost 12 | `scripts-rs` | `reset_admin_pin` |
| `warung.products` / `productFields` | Retail inventory item (`NUMERIC(12,2)` `cost_price`/`sell_price`, `stock_qty`, optional consignment & `nearest_expiry_date`) | `product-write-rs` / `products-rs` | `ProductInput`, `ProductRecord` |
| `PricingTier` (`warung.product_pricing_tiers`) | Quantity-based wholesale tier (`min_qty`, `tier_price`, `name`) | `types-rs` | `PricingTier` |
| `ConversionMap` (`warung.product_conversions`) | Unit conversion rule (e.g., 1 carton -> 40 pcs) with `conversion_ratio` and `auto_convert` | `types-rs` | `ConversionMap` |
| `StockMovement` (`warung.stock_movements`) | Inventory delta ledger (`adjustment`, `restock`, `sale`, `damaged`, `expired`, `stolen`, `conversion`) | `product-write-rs` | `StockMovementType`, `log_stock_change` |
| `CashSession` / `SessionHistory` (`warung.cashier_sessions`) | Shift cash drawer session (`open`/`closed`, starting/expected/actual cash, cash/qris/debt totals) | `types-rs` | `CashSession`, `SessionHistory` |
| `warung.customers` / `DebtEntry` (`warung.debt_ledger`) / `payDebt` | Customer kasbon/credit account and immutable debt ledger (`debt_added`, `debt_paid`) | `debt-rs` / `types-rs` | `DebtEntry`, `pay_debt` |
| `Discount` (`warung.discounts`) | Global or product discount (`fixed` / `percentage`, `min_purchase_amount`) | `types-rs` | `Discount` |
| `ConsignmentSummary` / `ConsignmentLog` (`warung.consignment_ledger`) | Supplier consignment sales & payout tracking (`unpaid`/`paid`, `cost_share`, `total_owed`) | `types-rs` | `ConsignmentSummary`, `ConsignmentLog` |
| `WarungSale` (`warung.sales`, `warung.sale_items`) | Atomic checkout transaction with `checkout_key` idempotency, `CASH`/`QRIS`/`DEBT`/`SPLIT` payment methods | `sales-rs` | `CreateSaleRequest`, `WarungSale` |
| `AgentProduct` / `AgentTransaction` (`agent.products`, `agent.transactions`) | AmarthaFin digital PPOB catalog & transaction (`e_wallet_topup`, `bill_payment`, `qris_deposit`, `cash_withdrawal`, `transfer`) | `agent-rs` | `AgentServiceType`, `AgentTransaction` |
| `FloatLedgerEntry` (`agent.float_ledger`, `agent.closings`) | Agent float balance movements (`deposit_in`, `deposit_out`, `commission_earned`, `fee_deducted`) and daily closings | `agent-rs` | `FloatLedgerEntry`, `AgentClosing` |
| `ensureCupsProxy` (`lib/print/proxy.ts`) | Loopback TCP forwarder `127.0.0.1:8631 -> host.docker.internal:631` for thermal receipt & cash-drawer `lp -o raw` jobs | `cups-proxy-rs` | `ensure_cups_proxy` |
| `ApiErrorEnvelope` | Standard API error response `{ "error": { "code": "...", "message": "..." } }` | `types-rs` | `ApiErrorEnvelope`, `ApiErrorBody` |
| `AiIntent` / Velo Assistant (`app/api/ai/command/route.ts`) | Natural-language Indonesian POS command parser (fallback regex classifier + Gemini/OpenAI HTTP) with 2-step confirmation | `ai-command-rs` | `AiIntent`, `fallback_intent_classifier` |
