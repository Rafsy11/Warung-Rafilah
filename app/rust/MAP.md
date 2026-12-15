# Whole-App Rust Migration Map — Warung Rafilah POS

## Goal
Port 100% of the Warung Rafilah POS backend (`app/`), middleware (`proxy.ts`), CUPS TCP proxy (`lib/print/proxy.ts`), and ops scripts (`scripts/*.mjs`) into a standalone Rust binary (`app/rust/app`) under `rust-anything`, serving the existing React/Tailwind/PWA frontend directly as static assets at cutover (`ADR-001`), verified to 100% `app replay` equivalence, 0% fallback rate, and 0 `obligations --check` blockers.

## ADR Index
See [DECISIONS.md](DECISIONS.md):
- `ADR-001` — Hybrid Backend-to-Rust Architecture with Static SPA Frontend at Cutover (`accepted`)
- `ADR-002` — HTTP and Validation Equivalence Bar (`accepted`)
- `ADR-003` — Database Driver, Precision, Concurrency Locks, and Password Hashing (`accepted`)
- `ADR-004` — Disabled Webhooks, External HTTP Effects, and AI Command Regex Engine (`accepted`)
- `ADR-005` — Target Build Platforms, Native Windows Toolchain, and Container Packaging (`accepted`)
- `ADR-006` — Wave Checkpoints, Shadow Verification, and Reversible Cutover Policy (`accepted`)

## Supporting References
- Domain terminology: [GLOSSARY.md](GLOSSARY.md)
- Port rules: [RULES.md](RULES.md)
- Measured crate map (generated): [PORT_MAP.md](PORT_MAP.md) *(generated at Checkpoint 0 via `rust-anything map app --write`)*
- Primary-source research:
  - [research/next.md](research/next.md)
  - [research/sqlx-postgres.md](research/sqlx-postgres.md)
  - [research/zod-garde.md](research/zod-garde.md)
  - [research/ai-regex.md](research/ai-regex.md)

## Open Questions
None. All Round 1 design-tree questions (`Q1`–`Q6`) were approved by the user on 2026-12-13.

## Out of Scope (`keep` — Stays in Frontend JS/TSX per `ADR-001`)
- `app/layout.tsx`, `app/page.tsx`, `app/login/`, `app/mobile/`, `app/pos/reports/`
- `components/layout/`, `components/mobile/`, `components/pos/`, `components/pwa/`
- `public/` (PWA manifest, service worker, icons, offline page)
- Browser-only `lib/` modules: `lib/useDeferredEffect.ts`, `lib/camera-errors.ts`, `lib/mobile-api.ts`, `lib/mobile-snapshot.ts`, `lib/keyboard/useGlobalHotkeys.ts`, `lib/print/bluetooth.ts`, `lib/print/receipt.ts` (client `fetch('/api/print')` wrapper), `lib/cache/product-cache.ts` (client `fetch('/api/products?limit=1000')` cache)

---

## Migration Waves & Unit Claims

### Phase 1–2 Infrastructure
| Item | State | Paths | Notes |
| --- | --- | --- | --- |
| Whole-app HTTP recording (`app-cases/`) | `done` | `app/rust/app-cases/`, `db/test-hooks/` | **335/335** cases (`35` inputs + `300` traps, 0 noise, DB reset+dump on `pos_test_record` PG16) |
| Axum Front Door (`rust/app`) | `done` | `app/rust/app/` | Scaffolded via `rust-anything app front-door app`; verified **335/335** baseline replay (100% fallback) |

### Wave 0 — Core Utilities, Types, Runtime Foundations & Ops Scripts
| Unit / Source File | Crate | State | Paths | Gate / Diff |
| --- | --- | --- | --- | --- |
| `lib/sanitize.ts` | `sanitize-rs` | `done` | `app/rust/sanitize-rs/` | Gate PASS (`2025/2025` exact, 607/607 held-out, 100% cov, 221L, reviewed) |
| `lib/auth.ts` | `auth-rs` | `done` | `app/rust/auth-rs/` | Gate PASS (`261/261` exact + `--messages`, 96/96 held-out, 62L, reviewed) |
| `lib/runtime-env.ts`, `lib/rbac.ts`, `lib/rate-limiter.ts`, `lib/validation.ts`, `lib/product-write.ts` (schema), `types/`, `lib/print/proxy.ts` | `pos-core` | `done` | `app/rust/pos-core/` | `fmt` + `clippy -D warnings` + `cargo test` 6/6 PASS (0 `unsafe`) |
| `lib/db.ts`, `lib/transaction.ts`, `lib/debt.ts`, `lib/audit-logger.ts`, `lib/product-write.ts` (`logStockChange`), `scripts/*.mjs` | `pos-db` | `done` | `app/rust/pos-db/` | `fmt` + `clippy -D warnings` + `cargo test` 4/4 PASS (0 `unsafe`) |

### Wave 1 — Middleware, Health, Auth & Webhook Stub (6 units)
| Unit | Crate / Module | State | Routes / Notes |
| --- | --- | --- | --- |
| `proxy.ts` | `pos-http::proxy` + `pos-core::jwt` | `done` | Axum middleware (JWT HS256, `core.sessions`, header strip, CSRF, `next.config.ts` + `proxy.ts` headers, reviewed) |
| `app/api/health/` | `pos-http::routes::health` | `done` | `GET /api/health` (kill switch `RUST_ANYTHING_UNIT_HEALTH=original`, replay PASS) |
| `app/api/auth/login/` | `pos-http::routes::auth` + `auth-rs` | `done` | `POST /api/auth/login` (wired via `app wire auth-rs`, dual rate limits, `spawn_blocking` bcrypt, replay PASS) |
| `app/api/auth/logout/` | `pos-http::routes::auth` | `done` | `POST /api/auth/logout` (wired via `app wire auth-rs`, session delete + audit + clear cookie, replay PASS) |
| `app/api/auth/me/` | `pos-http::routes::auth` | `done` | `GET /api/auth/me` (wired via `app wire auth-rs`, replay PASS) |
| `app/api/webhooks/qris/` | `pos-http::routes::webhooks` | `done` | `POST /api/webhooks/qris` (`404 Endpoint Disabled`, kill switch `RUST_ANYTHING_UNIT_QRIS_WEBHOOK=original`, replay PASS) |

### Wave 2 — Products, Inventory & Master Catalog (14 routes)
| Unit | State | Routes |
| --- | --- | --- |
| `app/api/products/` | `open` | `GET,POST /api/products` |
| `app/api/products/[id]/` | `open` | `PATCH,PUT,DELETE /api/products/{id}` |
| `app/api/products/lookup/` | `open` | `GET /api/products/lookup` |
| `app/api/products/quick-add/` | `open` | `POST /api/products/quick-add` |
| `app/api/products/adjust-stock/` | `open` | `POST /api/products/adjust-stock` |
| `app/api/products/convert-stock/` | `open` | `POST /api/products/convert-stock` |
| `app/api/products/conversion-map/` | `open` | `GET,POST,DELETE /api/products/conversion-map` |
| `app/api/products/bulk-delete/` | `open` | `POST /api/products/bulk-delete` |
| `app/api/products/[id]/tiers/` | `open` | `GET,POST /api/products/{id}/tiers` |
| `app/api/products/[id]/price-history/` | `open` | `GET /api/products/{id}/price-history` |
| `app/api/products/expiring-soon/` | `open` | `GET /api/products/expiring-soon` |
| `app/api/products/procurement-list/` | `open` | `GET /api/products/procurement-list` |
| `app/api/products/shrinkage-summary/` | `open` | `GET /api/products/shrinkage-summary` |
| `app/api/products/stock-movements/` | `open` | `GET /api/products/stock-movements` |
| `app/api/check-master-product/` | `open` | `GET,POST /api/check-master-product` |

### Wave 3 — Customers, Discounts, Consignment & Cashier Sessions (12 routes)
| Unit | State | Routes |
| --- | --- | --- |
| `app/api/customers/` | `open` | `GET,POST /api/customers` |
| `app/api/customers/[id]/` | `open` | `PATCH,PUT,DELETE /api/customers/{id}` |
| `app/api/customers/quick-add/` | `open` | `POST /api/customers/quick-add` |
| `app/api/customers/[id]/history/` | `open` | `GET /api/customers/{id}/history` |
| `app/api/customers/[id]/pay-debt/` | `open` | `POST /api/customers/{id}/pay-debt` |
| `app/api/discounts/` | `open` | `GET,POST /api/discounts` |
| `app/api/discounts/[id]/` | `open` | `PUT,DELETE /api/discounts/{id}` |
| `app/api/consignment/ledger/` | `open` | `GET,POST /api/consignment/ledger` |
| `app/api/cashier-sessions/` | `open` | `GET /api/cashier-sessions` |
| `app/api/cashier-sessions/active/` | `open` | `GET /api/cashier-sessions/active` |
| `app/api/cashier-sessions/open/` | `open` | `POST /api/cashier-sessions/open` |
| `app/api/cashier-sessions/close/` | `open` | `POST /api/cashier-sessions/close` |

### Wave 4 — Warung Sales & Financial Reports Engine (8 routes)
| Unit | State | Routes |
| --- | --- | --- |
| `app/api/sales/` | `open` | `GET,POST /api/sales` |
| `app/api/sales/cancel/` | `open` | `POST /api/sales/cancel` |
| `app/api/sales/confirm-manual/` | `open` | `POST /api/sales/confirm-manual` |
| `app/api/sales/recover/` | `open` | `GET /api/sales/recover` |
| `app/api/sales/status/` | `open` | `GET /api/sales/status` |
| `app/api/sales/daily-summary/` | `open` | `GET /api/sales/daily-summary` |
| `app/api/sales/product-performance/` | `open` | `GET /api/sales/product-performance` |
| `app/api/reports/net-profit/` | `open` | `GET /api/reports/net-profit` |

### Wave 5 — Agent Mode (AmarthaFin Digital Products & Float Ledger) (9 routes)
| Unit | State | Routes |
| --- | --- | --- |
| `app/api/agent/products/` | `open` | `GET,POST,PUT /api/agent/products` |
| `app/api/agent/transactions/` | `open` | `GET,POST /api/agent/transactions` |
| `app/api/agent/transactions/[id]/` | `open` | `PATCH /api/agent/transactions/{id}` |
| `app/api/agent/float-balance/` | `open` | `GET,POST /api/agent/float-balance` |
| `app/api/agent/float-ledger/` | `open` | `GET /api/agent/float-ledger` |
| `app/api/agent/rebalance-status/` | `open` | `GET /api/agent/rebalance-status` |
| `app/api/agent/daily-summary/` | `open` | `GET /api/agent/daily-summary` |
| `app/api/agent/closing/` | `open` | `POST /api/agent/closing` |
| `app/api/agent/closings/` | `open` | `GET /api/agent/closings` |

### Wave 6 — Hardware I/O, WAHA Debt Alerts & AI Command Assistant (4 routes)
| Unit | State | Routes |
| --- | --- | --- |
| `app/api/cash-drawer/` | `open` | `POST /api/cash-drawer` |
| `app/api/print/` | `open` | `POST /api/print` |
| `app/api/customers/[id]/send-debt-alert/` | `open` | `POST /api/customers/{id}/send-debt-alert` |
| `app/api/ai/command/` | `open` | `POST /api/ai/command` |
