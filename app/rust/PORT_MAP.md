# Port map: app

2 of 70 units have a Rust port; no original changed since it was recorded.

| Stage | Done | Progress |
| --- | ---: | --- |
| Ported | 2 of 70 units | `█░░░░░░░░░░░░░░░░░░░` 3% |
| Recorded | 2 of 2 ports | `████████████████████` 100% |
| Matching the original | 2 of 2 ports | `████████████████████` 100% |
| Gate passed | 2 of 2 ports | `████████████████████` 100% |
| Switched on | 0 of 2 ports | `░░░░░░░░░░░░░░░░░░░░` 0% |

**Next:** `lib/auth.ts` (gate passed): switch it on with `rust-anything enable rust/auth-rs`. 1 more port has a next step in the table below.

## Ports

| Unit | Crate | Status | Cases | Last diff | Last gate | Next step |
| --- | --- | --- | ---: | ---: | --- | --- |
| [`lib/auth.ts`](../lib/auth.ts) | [`rust/auth-rs`](../rust/auth-rs) | gate passed | 261 | 261/261 | passed | switch it on with `rust-anything enable rust/auth-rs` |
| [`lib/sanitize.ts`](../lib/sanitize.ts) | [`rust/sanitize-rs`](../rust/sanitize-rs) | gate passed | 2025 | 2025/2025 | passed | switch it on with `rust-anything enable rust/sanitize-rs` |

## Whole app

| Glue | Runs |
| --- | --- |
| `rust/app/src/units/auth.rs` | Rust only |

## Not ported yet

In the order `analyze` suggests.

| Unit | Status | Lines | Exports | Readiness |
| --- | --- | ---: | ---: | ---: |
| [`app/api/agent/float-balance/`](../app/api/agent/float-balance/) | ready | 56 | 2 | 95 |
| [`scripts/`](../scripts/) | ready | 109 | 2 | 73 |
| [`lib/cache/`](../lib/cache/) | ready | 60 | 3 | 88 |
| [`app/api/sales/cancel/`](../app/api/sales/cancel/) | caution | 84 | 1 | 94 |
| [`app/api/sales/confirm-manual/`](../app/api/sales/confirm-manual/) | caution | 75 | 1 | 94 |
| [`app/api/cashier-sessions/close/`](../app/api/cashier-sessions/close/) | caution | 118 | 1 | 93 |
| [`app/api/consignment/ledger/`](../app/api/consignment/ledger/) | caution | 74 | 2 | 95 |
| [`app/api/products/quick-add/`](../app/api/products/quick-add/) | caution | 84 | 1 | 95 |
| [`app/api/reports/net-profit/`](../app/api/reports/net-profit/) | caution | 138 | 1 | 90 |
| [`app/api/auth/login/`](../app/api/auth/login/) | caution | 156 | 1 | 86 |
| [`app/api/cashier-sessions/open/`](../app/api/cashier-sessions/open/) | caution | 37 | 1 | 97 |
| [`app/api/auth/logout/`](../app/api/auth/logout/) | caution | 36 | 1 | 95 |
| [`app/api/products/[id]/tiers/`](../app/api/products/[id]/tiers/) | caution | 74 | 2 | 89 |
| [`proxy.ts`](../proxy.ts) | caution | 121 | 1 | 83 |
| [`app/api/agent/rebalance-status/`](../app/api/agent/rebalance-status/) | caution | 97 | 1 | 92 |
| [`app/api/agent/products/`](../app/api/agent/products/) | caution | 135 | 3 | 85 |
| [`app/api/discounts/[id]/`](../app/api/discounts/[id]/) | caution | 83 | 2 | 86 |
| [`app/api/discounts/`](../app/api/discounts/) | caution | 69 | 2 | 92 |
| [`app/api/products/[id]/`](../app/api/products/[id]/) | caution | 84 | 3 | 85 |
| [`app/api/products/adjust-stock/`](../app/api/products/adjust-stock/) | caution | 76 | 1 | 90 |
| [`app/api/products/convert-stock/`](../app/api/products/convert-stock/) | caution | 99 | 1 | 88 |
| [`types/`](../types/) | ready | 44 | 0 | 98 |
| [`app/api/agent/transactions/`](../app/api/agent/transactions/) | caution | 112 | 2 | 87 |
| [`app/api/agent/transactions/[id]/`](../app/api/agent/transactions/[id]/) | caution | 107 | 1 | 87 |
| [`app/api/customers/quick-add/`](../app/api/customers/quick-add/) | caution | 54 | 1 | 93 |
| [`app/api/products/conversion-map/`](../app/api/products/conversion-map/) | caution | 67 | 3 | 90 |
| [`app/api/customers/[id]/`](../app/api/customers/[id]/) | caution | 52 | 3 | 91 |
| [`app/api/customers/[id]/send-debt-alert/`](../app/api/customers/[id]/send-debt-alert/) | caution | 55 | 1 | 92 |
| [`app/api/products/lookup/`](../app/api/products/lookup/) | caution | 51 | 1 | 93 |
| [`app/api/agent/closings/`](../app/api/agent/closings/) | caution | 30 | 1 | 95 |
| [`app/api/agent/daily-summary/`](../app/api/agent/daily-summary/) | caution | 57 | 1 | 88 |
| [`app/api/check-master-product/`](../app/api/check-master-product/) | caution | 150 | 2 | 83 |
| [`app/api/customers/`](../app/api/customers/) | caution | 39 | 2 | 93 |
| [`app/api/products/bulk-delete/`](../app/api/products/bulk-delete/) | caution | 38 | 1 | 94 |
| [`app/api/products/procurement-list/`](../app/api/products/procurement-list/) | caution | 31 | 1 | 95 |
| [`app/api/products/shrinkage-summary/`](../app/api/products/shrinkage-summary/) | caution | 32 | 1 | 95 |
| [`app/api/products/stock-movements/`](../app/api/products/stock-movements/) | caution | 30 | 1 | 95 |
| [`app/api/sales/status/`](../app/api/sales/status/) | caution | 31 | 1 | 95 |
| [`app/login/`](../app/login/) | keep | 205 | 1 | 83 |
| [`lib/keyboard/`](../lib/keyboard/) | keep | 222 | 1 | 83 |
| [`app/api/agent/closing/`](../app/api/agent/closing/) | caution | 25 | 1 | 95 |
| [`app/api/agent/float-ledger/`](../app/api/agent/float-ledger/) | caution | 18 | 1 | 96 |
| [`app/api/cashier-sessions/`](../app/api/cashier-sessions/) | caution | 21 | 1 | 95 |
| [`app/api/cashier-sessions/active/`](../app/api/cashier-sessions/active/) | caution | 24 | 1 | 95 |
| [`app/api/customers/[id]/history/`](../app/api/customers/[id]/history/) | caution | 29 | 1 | 94 |
| [`app/api/customers/[id]/pay-debt/`](../app/api/customers/[id]/pay-debt/) | caution | 37 | 1 | 91 |
| [`app/api/products/`](../app/api/products/) | caution | 132 | 2 | 82 |
| [`app/api/products/[id]/price-history/`](../app/api/products/[id]/price-history/) | caution | 29 | 1 | 94 |
| [`app/api/products/expiring-soon/`](../app/api/products/expiring-soon/) | caution | 24 | 1 | 95 |
| [`app/api/sales/daily-summary/`](../app/api/sales/daily-summary/) | caution | 34 | 1 | 93 |
| [`app/api/sales/recover/`](../app/api/sales/recover/) | caution | 27 | 1 | 95 |
| [`app/mobile/`](../app/mobile/) | keep | 5 | 1 | 100 |
| [`app/api/auth/me/`](../app/api/auth/me/) | caution | 9 | 1 | 98 |
| [`app/api/cash-drawer/`](../app/api/cash-drawer/) | caution | 37 | 1 | 90 |
| [`app/api/webhooks/qris/`](../app/api/webhooks/qris/) | ready | 4 | 1 | 98 |
| [`app/api/health/`](../app/api/health/) | caution | 11 | 1 | 95 |
| [`app/api/sales/product-performance/`](../app/api/sales/product-performance/) | caution | 37 | 1 | 88 |
| [`components/pwa/`](../components/pwa/) | keep | 97 | 4 | 77 |
| [`app/api/print/`](../app/api/print/) | caution | 173 | 1 | 64 |
| [`app/api/sales/`](../app/api/sales/) | caution | 373 | 2 | 54 |
| [`public/`](../public/) | ready | 66 | 0 | 73 |
| [`components/Layout/`](../components/Layout/) | keep | 588 | 2 | 60 |
| [`lib/print/`](../lib/print/) | caution | 194 | 4 | 50 |
| [`components/mobile/`](../components/mobile/) | keep | 213 | 3 | 54 |
| [`app/`](../app/) | keep | 813 | 2 | 42 |
| [`app/pos/reports/`](../app/pos/reports/) | keep | 865 | 1 | 33 |
| [`app/api/ai/command/`](../app/api/ai/command/) | caution | 893 | 1 | 5 |
| [`components/pos/`](../components/pos/) | keep | 8751 | 17 | 0 |

9 of these units have no port on purpose (0 blocked, 9 kept in the original), so 59 units are left to port:

- `app/login/`: keep, UI code: keep in the original language
- `lib/keyboard/`: keep, UI code: keep in the original language
- `app/mobile/`: keep, UI code: keep in the original language
- `components/pwa/`: keep, UI code: keep in the original language
- `components/Layout/`: keep, UI code: keep in the original language
- `components/mobile/`: keep, UI code: keep in the original language
- `app/`: keep, UI code: keep in the original language
- `app/pos/reports/`: keep, UI code: keep in the original language
- `components/pos/`: keep, UI code: keep in the original language

## Port details

### `lib/auth.ts` in `rust/auth-rs`

- **Status:** gate passed
- **Next step:** switch it on with `rust-anything enable rust/auth-rs`
- **Source:** [`lib/auth.ts`](../lib/auth.ts)
- **Crate:** [`rust/auth-rs`](../rust/auth-rs), TypeScript/JavaScript (`napi`): [`src/port.rs`](../rust/auth-rs/src/port.rs), [`cases.jsonl`](../rust/auth-rs/cases.jsonl), [`rust-anything.json`](../rust/auth-rs/rust-anything.json)
- **Recording:** 261 cases, 23.8 KB
- **Original:** unchanged
- **Last diff:** 261/261 cases match, 2026-12-13
- **Last gate:** passed, 261/261 cases match, 2026-12-13
- **Speed:** not measured (`rust-anything report` measures it)
- **In Rust:** `verifyPin`
- **Kept in the original:** `hashPin`
- **Switched on:** no
- **Last change:** 2026-12-14: wired to POST /api/auth/login, POST /api/auth/logout, GET /api/auth/me, gate SKIPPED

### `lib/sanitize.ts` in `rust/sanitize-rs`

- **Status:** gate passed
- **Next step:** switch it on with `rust-anything enable rust/sanitize-rs`
- **Source:** [`lib/sanitize.ts`](../lib/sanitize.ts)
- **Crate:** [`rust/sanitize-rs`](../rust/sanitize-rs), TypeScript/JavaScript (`napi`): [`src/port.rs`](../rust/sanitize-rs/src/port.rs), [`cases.jsonl`](../rust/sanitize-rs/cases.jsonl), [`rust-anything.json`](../rust/sanitize-rs/rust-anything.json)
- **Recording:** 2025 cases, 169.2 KB
- **Original:** unchanged
- **Last diff:** 2025/2025 cases match, 2026-12-13
- **Last gate:** passed, 2025/2025 cases match, 2026-12-13
- **Speed:** not measured (`rust-anything report` measures it)
- **In Rust:** `sanitizeString`, `sanitizeLikePattern`, `sanitizeNumber`, `sanitizeUuid`, `sanitizePhoneNumber`, `sanitizeBarcode`, `sanitizeEmail`, `escapeHtml`, `safeJsonParse`
- **Kept in the original:** -
- **Switched on:** no
- **Last change:** none

Regenerate with `rust-anything map app --write`. Commit this file: when the original changes upstream, the next map marks every port whose recording it outdated.
