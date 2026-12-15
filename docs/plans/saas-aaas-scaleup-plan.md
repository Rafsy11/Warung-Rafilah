# Fahinex POS — UMKM SaaS & AaaS Scale-Up Plan

## Executive Overview & Non-Negotiable Boundaries

This roadmap scales the single-store Warung Rafilah POS (`d:\My Web\Warung-Rafilah`) into a multi-tenant UMKM **Software-as-a-Service (SaaS)** and **Agent/Automation-as-a-Service (AaaS)** platform across seven strictly dependency-ordered chunks.

- **Single-Merchant Baseline**: Next.js `^16.3.5`, React `19.2.4`, Tailwind CSS `^4`, PostgreSQL 16 (`db/init/001_schema.sql` + `app/migrations/004_audit_logs.sql` through `022_transaction_integrity.sql`), Docker services (`pos_postgres`, `pos_nextjs`, `pos_n8n`, `pos_waha`, `pos_nginx_ssl`, `cloudflared` in `docker-compose.yml`), and paused Wave 2+ Rust gateway (`app/rust/HANDOFF.md`).
- **Financial & Integrity Invariants**: Every chunk preserves atomic checkout idempotency (`checkout_key`), server-side total validation, immutable cost snapshots (`warung.stock_movements`, `warung.sale_items`), advisory-locked ledger serialization (`app/lib/transaction.ts`), and passing PGlite/PostgreSQL verification in `app/tests/integrity.test.ts` and `app/tests/backup.test.ts`.
- **Canonical Brand & Design Grounding**: All UI and UX specifications align to **Fahinex Brand Identity v1.0** (Dominant Obsidian Black `#070709` dark-first theme with Light Mode `#F4F8F8` toggle and Core Teal `#008080` / Signal Teal `#14B8A6`) defined in `app/app/globals.css` and `app/components/brand/FahinexLogo.tsx`, plus `modern-web-guidance` standards.
- **Figma MCP Quota Note**: Inspecting Figma file `O6EhLt9qkayXBUGSsvPWnC` via `figma_figma:get_metadata` hit the Starter-plan tool-call rate limit (`You've reached the Figma MCP tool call limit on the Starter plan`). Design alignment across all chunks therefore grounds in the verified implemented Fahinex v1.0 tokens (`app/app/globals.css`, `app/components/brand/FahinexLogo.tsx`, `app/components/ui/ModalDialog.tsx`, `app/app/login/page.tsx`) while explicitly flagging legacy pre-Fahinex draft drift in `DESIGN.md` and `.impeccable/design.json` (`#4c8ff7` / `#3b82f6` Vibrant Blue, `#818cf8` Indigo, `Outfit` font, `"Midnight Ritel Studio"`).
- **Hard Native App Boundary**: Native app conversion (desktop Tauri / mobile Capacitor) is **explicitly deferred** until Chunks 1–6 web capabilities are feature-complete and verified in production. Zero native-app code, wrappers, or mobile-native build tooling may enter Chunks 1–6.

---

## Dependency DAG & Phase Ordering Summary

```text
[Chunk 1: POS UI/UX Simplification & Accessible Toast System]
        │
        ▼
[Chunk 2: UMKM Onboarding, Guided Empty States & Tenant Brand Neutralization]
        │
        ▼
[Chunk 3: Multi-Tenant SaaS Data Model & PostgreSQL RLS Isolation]
        │
        ├───────────────────────────────────────┐
        ▼                                       ▼
[Chunk 4: SaaS Auth, Granular RBAC,      (depends on 3 & 4)
 Self-Serve Signup & Billing]                   │
        │                                       ▼
        └──────────────────────────────▶ [Chunk 5: AaaS Control Plane &
                                          API/Webhook Productization]
                                                │
                                                ▼
                                         [Chunk 6: Cloud Observability, Ops,
                                          Offline Sync & Multi-Outlet Scaling]
                                                │
                                                ▼  (HARD GATE: Chunks 1–6 complete)
                                         [Chunk 7: Post-Feature-Complete Boundary:
                                          Native App Conversion (DEFERRED)]
```

| Chunk | Title | Upstream Dependencies | DB Migrations | Primary Value Unlocked |
| :--- | :--- | :--- | :--- | :--- |
| **Chunk 1** | Immediate POS UI/UX Simplification & Accessible Toast System | None (baseline repo) | None (`0` schema changes) | Eliminates cashier confusion, removes `Agent` UI flow & noisy network indicator, introduces top-layer accessible toast feedback |
| **Chunk 2** | UMKM Onboarding, Guided Empty States & Tenant Brand Neutralization | Chunk 1 | `023` (`core.store_settings` / opt-in flags) | Removes single-warung hardcoding, stops false PPOB critical alerts for non-PPOB stores, guides day-1 UMKM setup |
| **Chunk 3** | Multi-Tenant SaaS Data Model & PostgreSQL RLS Isolation | Chunk 2 | `024+` (`core.tenants`, `core.outlets`, `tenant_id`/`outlet_id`, RLS) | Enforces strict PostgreSQL `FORCE ROW LEVEL SECURITY` across all tenant & outlet data |
| **Chunk 4** | SaaS Auth, Granular RBAC, Self-Serve Signup & Subscription Billing | Chunk 3 | Additive membership, role, plan & billing tables | Enables self-serve UMKM signup, staff invites, capability RBAC, plan entitlements, and QRIS subscription billing |
| **Chunk 5** | AaaS (Agent/Automation-as-a-Service) & API/Webhook Productization | Chunk 3 & Chunk 4 | Additive AaaS key, webhook, usage & job tables | Monetizes Velo AI, WhatsApp/n8n automations, and optional PPOB engine as metered opt-in AaaS capabilities |
| **Chunk 6** | Cloud Observability, Ops, Offline Sync & Multi-Outlet Scaling | Chunk 3–5 | Additive outbox/sync indexes & pooling config | Production SaaS reliability: PgBouncer scaling, tenant-aware backups, IndexedDB offline sync, optional Rust Wave 2+ |
| **Chunk 7** | Post-Feature-Complete Boundary: Native App Conversion | **Chunks 1–6 verified in production** | None (client thin-shell boundary only) | Hardware-native Windows/Linux/Android shells after web SaaS/AaaS contracts stabilize |

---

## UMKM SaaS & AaaS Product & Operational Considerations Matrix

| Dimension | Single-Warung Friction Today | SaaS / AaaS Scale-Up Strategy | Target Chunks |
| :--- | :--- | :--- | :--- |
| **Onboarding Friction** | 13–14 header buttons, exposed `F2 Agent` PPOB mode, technical `NetworkStatusModal`, empty `CartTable`/`AdminWorkspace` without next steps, unconditional `"SALDO FLOAT PPOB KRITIS"` alert (`0 < 200000`) | Clean counter-first cashier header (`<=6` owner / `<=4` cashier controls), dormant PPOB UI, store setup wizard, 3-step first-run checklist, contextual empty-state CTAs, opt-in PPOB alert gating | Chunks 1, 2 |
| **Brand & White-Label Neutrality** | `"Warung Rafilah"` hardcoded across 13+ UI/API/print/PWA files plus single-tenant n8n debt webhook | Dynamic store identity (`core.store_settings` -> `core.tenants` / `core.outlets`) driving headers, login subtitle, receipts (`api/print`, `bluetooth.ts`), QRIS card, CSV/PDF reports, Velo prompts, and PWA metadata | Chunks 2, 3 |
| **Multi-Tenancy & Isolation** | Zero `tenant_id`/`outlet_id` columns; global unique `uq_products_barcode` and `closing_date`; global `agent.float_ledger`; un-scoped `localStorage` keys | Transaction-local `set_config('app.current_tenant_id', ...)` with PostgreSQL `FORCE ROW LEVEL SECURITY`, tenant/outlet-scoped unique indexes, tenant-prefixed client caches (`pos-draft`, `product-cache.ts`), and automated cross-tenant leakage tests | Chunk 3 |
| **Pricing & Packaging** | Single local install; flat 3-role RBAC (`owner`, `cashier`, `agent_operator`); no plan entitlements | Tiered UMKM packaging: **Starter UMKM** (1 outlet, core retail POS + shift + bon), **Pro Multi-Outlet** (multiple outlets, transfer/consolidated reporting, granular staff roles), **AaaS Add-on** (Velo AI quota, WA/n8n automations, PPOB module, API/webhooks) | Chunks 4, 5 |
| **AaaS Decoupling** | Velo AI (`AIAssistant.tsx`), n8n/WAHA (`pos_n8n`, `pos_waha`), and PPOB (`AgentWorkspace.tsx`, `agent.*`) tightly coupled into one local deployment | Decoupled **AaaS Control Plane**: opt-in feature flags, per-tenant scoped API keys, HMAC-signed outbound webhooks with retry/DLQ, usage metering, and isolated worker queues—keeping default cashier UI distraction-free | Chunk 5 |
| **Offline Resilience** | `navigator.onLine` badge + `public/offline.html` read-only fallback; single `localStorage` `pos-checkout:${userId}` replay | Event-driven offline/online toast transitions, IndexedDB catalog & offline transaction queue with idempotent `checkout_key` replay, conflict-safe stock reconciliation on reconnect | Chunks 1, 6 |
| **Supportability & Ops** | Local `max: 8` `pg.Pool` (`lib/db.ts`), advisory lock `824731` global across whole DB (`lib/transaction.ts`), manual single-node backup (`backup-db-verified.sh`) | Tenant-scoped advisory locks, PgBouncer transaction pooling, structured JSON logs with `tenant_id`/`request_id`, automated off-site encrypted backups with tenant export/restore | Chunks 3, 6 |

---

## Chunk 1: Immediate POS UI/UX Simplification & Accessible Toast System

**Status**: **Implemented in `app/`** (verified with `chunk1-ui-helpers.test.ts`, `npm run lint -- --quiet`, `npm run typecheck`, `npm test`, and `npm run build`).

### 1. Objective & Business Rationale

New UMKM cashiers and owners currently face a crowded top bar (13–14 interactive controls including 7 separate utility icon buttons), an unneeded `F2 Agent` PPOB workspace mode in primary navigation, a confusing permanent `#system-online-badge` + technical `NetworkStatusModal`, blocking `window.alert()` calls during shift closing, and a brittle single-object `toast` banner in `app/app/page.tsx`. Simplifying the POS chrome and upgrading feedback to a standards-compliant top-layer toast system immediately cuts cognitive load for new merchants without touching database schemas or breaking existing financial APIs.

### 2. Dependencies & Prerequisites

- **Upstream Dependencies**: None (executes directly against the verified baseline repository).
- **Invariants to Maintain**:
  - Preserve `agent.*` backend tables, `/api/agent/*` endpoints, `+ DIGITAL` item support in `CartTable.tsx`, and `app/tests/integrity.test.ts` (`adjustFloat`, `report`, `checkout`, `cancel`, `confirm`).
  - Keep `app/components/pos/AgentWorkspace.tsx` dormant/unimported in the repo (or type-clean) until Chunk 5 AaaS opt-in so `npm run typecheck` stays green without breaking existing `agent.*` hooks.

### 3. Exact Scope & Explicit Out-of-Scope

**Exact Scope:**

1. **Header Control Reduction (`AppShell.tsx`, `pos-workspace.css`)**:
   - Reduce `#pos-header` interactive controls to `<= 6` total for `owner` (`Warung`, `Admin`, `Velo`, `Alat`, `Tutup Shift`, `Akun`) and `<= 4` total for `cashier` (`Warung`, `Alat`, `Tutup Shift`, `Akun`), or `<= 4` / `<= 3` excluding `#pos-mode-navigation`.
   - Consolidate the 7 `#header-utility-buttons` into up to 2 high-frequency direct buttons (**Velo AI** `[F6]` owner-only + **Tutup Shift** `hidden sm:flex` when session is open) plus a single **Alat (`#btn-utility-menu`)** popover/dropdown menu housing *Mode Terang/Gelap*, *Cetak Struk [F10]*, *Laporan Harian* (owner-only -> `/pos/reports`), *Kalkulator [Alt+C]*, *Panduan Shortcut [F8]*, and *Refresh Halaman*.
2. **Remove Agent Mode/Page from UI Flow (`page.tsx`, `AppShell.tsx`, `BottomNav.tsx`, `MobileWorkspace.tsx`, `KeyboardShortcutsModal.tsx`, `useGlobalHotkeys.ts`)**:
   - Narrow active POS mode union from `'warung' | 'agent' | 'admin'` to `'warung' | 'admin'`.
   - Safely coerce any legacy `localStorage` `'pos_preferred_mode' === 'agent'` or URL `?mode=agent` to `'warung'`.
   - Remove `#btn-mode-agent`, footer `#btn-footer-f2`, `BottomNav` `Agent` tab, `MobileWorkspace` `Layanan agen` link, and `KeyboardShortcutsModal` `F2` row; make `onF2` optional in `useGlobalHotkeys.ts`.
3. **`<640px` Mobile Parity (`AppShell.tsx`, `BottomNav.tsx`)**:
   - Keep `BottomNav` to 4 clean tabs (`Beranda -> /mobile`, `Kasir`, `Admin` [owner-only], `Menu`).
   - Hide desktop `#btn-close-shift` below `640px` (`hidden sm:flex`) so mobile relies on `BottomNav`'s `Menu` drawer without duplicating shift-close controls.
   - Add an owner-only `Laporan Harian` (`/pos/reports`) tile inside `BottomNav`'s `Menu` drawer for parity when desktop utility controls are hidden.
4. **Network Status Indicator & Modal Cleanup (`AppShell.tsx`, `pos-workspace.css`)**:
   - Remove `#system-online-badge` and `<NetworkStatusModal />` from `AppShell.tsx` and remove `#system-online-badge` CSS rules from `pos-workspace.css`.
   - Fire network state toasts via `useToast()` **only** on real `online -> offline` warning and `offline -> online` recovery transitions (zero toast on healthy initial mount).
5. **Accessible Toast Notification System (`ToastProvider.tsx`, `layout.tsx`, `globals.css`, `page.tsx`)**:
   - Implement container-level `popover="manual"` on `<div role="region" aria-label="Notifikasi" className="toast-region">`, toggled with `showPopover()` / `hidePopover()` inside feature-detection (`Object.hasOwn(HTMLElement.prototype, 'popover')`) and `try/catch` with `position: fixed` fallback.
   - Per-toast React-managed focusable `<button type="button" aria-label="Tutup notifikasi">` (never `popovertargetaction="hide"` or per-item `popover="manual"`).
   - Screen-reader announcement using `document.ariaNotify(text, { priority })` when available, updating pre-mounted `.sr-only` polite/assertive live regions **only** when `typeof document.ariaNotify !== 'function'` to avoid double announcements.
   - Auto-dismiss (`5000ms` for `'success' | 'info'`, persistent for `'error'`/`'warning'` or explicit dismiss), pause on pointer hover and keyboard focus inside any toast control, never steal focus on appear, and restore focus on dismiss (next toast's close button or prior focused element).
   - Suppress surfacing toasts while any `<dialog[open], [role="dialog"][aria-modal="true"]>` is open, queuing and flushing automatically via `MutationObserver` once all modals close.
6. **In-Modal Error & Shift-Close Reconciliation (`QrisPaymentModal.tsx`, `CashSessionModal.tsx`)**:
   - Render an inline `role="alert"` error banner inside `#qris-payment-card` when `/api/sales/confirm-manual` or `/api/sales/cancel` fails (instead of relying on a suppressed background toast).
   - Replace `window.alert(...)` in `CashSessionModal.tsx` with an inline reconciliation summary (`Expected Cash`, `Actual Cash`, `Selisih`) inside `<dialog id="cash-session-dialog">` and invoke `onSuccess(null)` only when the cashier confirms the summary.
7. **Capture-Phase `Escape` Precedence (`useGlobalHotkeys.ts`, `AppShell.tsx`, `page.tsx`)**:
   - Close open header menus/popovers (`#btn-utility-menu`, `#user-profile-menu`, `:popover-open` excluding `.toast-region`) and open dialogs (`dialog[open]`, calculator, shortcuts, kas detail, Velo AI) before ever invoking `setCart([])`.

**Explicit Out-of-Scope:**

- Changing or removing `"Warung Rafilah"` strings or introducing `core.store_settings` (Chunk 2).
- Gating `/api/agent/rebalance-status` or replacing `window.confirm()` print/admin prompts (Chunk 2).
- Multi-tenant database migrations, RLS, or auth/RBAC restructuring (Chunks 3–4).
- Deleting `app/app/api/agent/*` or `agent.*` SQL tables (Chunk 5 opt-in AaaS).
- Native mobile/desktop app packaging (Chunk 7).

### 4. Verified Affected Paths & Symbols (Implemented in `app/`)

| Path | Verified Symbols / Line Ranges | Implemented Role in Chunk 1 |
| :--- | :--- | :--- |
| `app/lib/pos/mode.ts` | `PosMode` (L5), `isAgentModeRequested` (L15–17), `sanitizePosMode` (L32–49) | Narrowed POS mode union (`'warung' \| 'admin'`), role-aware mode sanitization, and legacy `'agent'` coercion |
| `app/lib/toast/toastQueue.ts` | `ToastType` (L1), `ToastItem` (L3–9), `ToastQueueState` (L11–14), `buildAriaAnnouncement` (L71–75), `enqueueToast` (L128–140), `dismissToast` (L151–166), `deferOrEnqueueToast` (L179–196), `flushDeferredToasts` (L206–229) | Pure toast stack state machine with dedupe, cap (`4` visible / `8` deferred), modal deferral/flush, and announcement formatting |
| `app/components/ui/ToastProvider.tsx` | `ToastType` (L26), `useToast` (L89–91), `ToastProvider` (L103–481) | Container-level `popover="manual"` top-layer toast stack, `ariaNotify` / `.sr-only` live-region fallback, modal suppression (`MutationObserver`), pointer/focus pause, and focus restoration |
| `app/tests/chunk1-ui-helpers.test.ts` | 7 Node unit tests (L19–329) | Verifies `mode.ts` (`sanitizePosMode`, `isAgentModeRequested`) and `toastQueue.ts` (durations, dedupe, capping, dismiss, modal deferral/flush, `buildAriaAnnouncement`) |
| `app/app/layout.tsx` | `RootLayout` (L58–96), `<ToastProvider>` inside `<PwaRegistration>` (L90–92) | Wraps `{children}` in `<ToastProvider>` inside `<PwaRegistration>` |
| `app/app/globals.css` | `dialog.app-modal-dialog` (L289–379), `.toast-region` / `.toast-card` / `.toast-close-btn` / `@starting-style` / `prefers-reduced-motion` (L382–518) | Top-layer `.toast-region:is(:popover-open, .\:popover-open)` + fixed fallback, semantic borders, discrete entry transitions, and WCAG 1.4.4/1.4.10/1.4.12 reflow safety |
| `app/components/Layout/AppShell.tsx` | `AppShell` (L50–728), transition-only network toasts (L83–107), `#pos-header` (L316), `#pos-mode-navigation` (L338–377), `#btn-toggle-ai` (L394–410), `#btn-utility-menu` / `#utility-menu-popover` (L414–575), `#btn-close-shift` (`hidden sm:flex` L581–592), `#user-profile-menu` (L597–652), `#pos-footer` (L678–725); `#system-online-badge`, `<NetworkStatusModal />`, `#btn-mode-agent`, `#btn-footer-f2` (removed) | Consolidated utilities into `#btn-utility-menu` + direct Velo / `Tutup Shift`; removed Agent nav/footer & network badge/modal; transition-only network toasts; coordinated Escape menu closing |
| `app/components/Layout/BottomNav.tsx` | `BottomNavProps` (`mode: PosMode`, L9–11), `BottomNav` (L24–238), owner-only `Laporan Harian` (`/pos/reports`) tile (L103–112), 4-tab `#mobile-bottom-nav` (L178–235); `Agent` tab (removed) | Narrowed `mode` to `PosMode`, removed `Agent` tab, added owner-only `Laporan Harian` tile to operational drawer |
| `app/app/pos-workspace.css` | `#pos-header` / `#pos-mode-navigation` / `#btn-toggle-ai` / `#btn-utility-menu` / `#btn-close-shift` / `#utility-menu-popover` / `#user-dropdown-menu` / `#pos-footer` (L20–33); `#system-online-badge` rules (removed) | Removed obsolete badge rules and aligned compact header/menu focus & target sizing |
| `app/app/page.tsx` | `PosDashboard` (L41–844), `mode` (`PosMode`, L42), `useToast` (L46), `handleModeChange` (L146–152), `sanitizePosMode` / `isAgentModeRequested` (L161–177), `handleEscape` (L553–580), `ModalDialog` `#kas-detail-dialog` (L636–684); `<AgentWorkspace />`, `handleF2`, local `toast` banner state (removed) | Removed `agent` mode & `handleF2`, sanitized legacy `pos_preferred_mode`/`?mode=agent`, wired `useToast()` & `ModalDialog`, guarded capture-phase `Escape` |
| `app/lib/keyboard/useGlobalHotkeys.ts` | `HotkeysConfig` (`onF2?: () => void`, L3–25), `useGlobalHotkeys` (L42–277), optional `case 'F2'` (L71–76), capture-phase `case 'Escape'` precedence (L128–148) | Made `onF2` optional; ensured capture-phase `Escape` yields to open menus/popovers/dialogs before clearing cart |
| `app/components/pos/KeyboardShortcutsModal.tsx` | `KeyboardShortcutsModal` (L11–152), `shortcutGroups` (L27–71); `F2` row (removed) | Removed `F2` Agent mode row |
| `app/components/mobile/MobileWorkspace.tsx` | `MobileWorkspace` (L25–177), `.mobile-link-list` (L148–151); `/?mode=agent` `Layanan agen` link (removed) | Removed `/?mode=agent` link |
| `app/components/pos/QrisPaymentModal.tsx` | `QrisPaymentModal` (L22–233), `handleConfirmManual` (L32–54), `handleCancel` (L56–78), inline `#qris-error-banner` `role="alert"` (L176–185) | Added inline `role="alert"` error banner inside `#qris-payment-card` for confirm/cancel/network errors |
| `app/components/pos/CashSessionModal.tsx` | `CashSessionModal` (L26–256), `closedSummary` inline reconciliation (L31, L66–72, L99–150); `window.alert` (removed) | Replaced `window.alert` with inline reconciliation summary (`Expected Cash`, `Actual Cash`, `Selisih`) before calling `onSuccess(null)` |
| `app/components/pos/AdminWorkspace.tsx` | `AdminWorkspaceProps.onToast` (L103–106) | Compatible with `useToast().showToast` |
| `app/components/pos/AgentWorkspace.tsx` | `AgentWorkspace` (L1–638) | Remains dormant/unimported in repo until Chunk 5 |

### 5. Fahinex Obsidian Black & `modern-web-guidance` Design Alignment

- **Fahinex Tokens (`app/app/globals.css`)**: `.toast-card` uses flat tonal layering (`bg-surface-container-lowest` `#101114` dark / `#FFFFFF` light, `border-outline-variant` `#262932` / `#D4E2E2`, `text-on-surface` `#F4F4F5` / `#0F172A`) with a crisp `3px` left semantic border (`--signal-teal` `#14B8A6` info, `--success` `#34D399` / `#0F766E`, `--warning` `#FBBF24` / `#B45309`, `--error` `#F87171` / `#DC2626`) and zero heavy blurred drop shadows.
- **Legacy Doc Drift Flag**: Do **not** use legacy `DESIGN.md` / `.impeccable/design.json` colors (`#4c8ff7`, `#3b82f6`, `#818cf8`) or `Outfit` body typography. All styling honors `app/app/globals.css` (`Plus Jakarta Sans`, `Inter`, `JetBrains Mono` with `tabular-nums slashed-zero`) and `FahinexLogo.tsx`.
- **`modern-web-guidance` Compliance**:
  - `persistent-toast-notifications`: Top-layer `popover="manual"` container (`showPopover()`/`hidePopover()`), `ariaNotify()` + mutually exclusive `.sr-only` live-region fallback, focus/hover pause, non-focus-stealing appearance, dismiss focus restoration, modal suppression queue, `@starting-style` + `transition-behavior: allow-discrete`, and `@media (prefers-reduced-motion: reduce)`.
  - WCAG 1.4.4 / 1.4.10 / 1.4.12: `inline-size: min(calc(100dvw - 1.5rem), 26rem)`, `overflow-wrap: anywhere`, `--target-size` (`>= 44px` on `(pointer: coarse)`), and clear `:focus-visible` `2px solid var(--signal-teal)` outline.

### 6. Objective Verification Criteria

1. `cd app && npm run lint -- --quiet` exits `0`.
2. `cd app && npm run typecheck` exits `0` (including dormant `AgentWorkspace.tsx`).
3. `cd app && npm test` exits `0` (`integrity.test.ts`, `backup.test.ts`, and pure Node unit tests for mode sanitization `'agent' -> 'warung'` and toast queue/timer/modal-suppression helpers).
4. `cd app && npm run build` exits `0`.
5. `graphify update .` succeeds from `d:\My Web\Warung-Rafilah`.
6. DOM & Code Audit confirms: zero Agent controls in `#pos-mode-navigation`, `#pos-footer`, `BottomNav`, `MobileWorkspace`, and `KeyboardShortcutsModal`; zero `#system-online-badge` or `<NetworkStatusModal />`; `<= 6` owner / `<= 4` cashier header interactive elements; zero `window.alert(` in `CashSessionModal.tsx`; inline `role="alert"` in `QrisPaymentModal.tsx`; capture-phase `Escape` closes menus/dialogs before clearing cart.

---

## Chunk 2: UMKM Onboarding, Guided Empty States & Tenant Brand Neutralization

### 1. Objective & Business Rationale

Even after Chunk 1 cleans up the header and notifications, any new UMKM installing or signing into the app still sees `"Warung Rafilah"` everywhere (login, header, receipts, QRIS screen, Velo AI, WhatsApp debt alerts, PWA manifest), gets hit with a critical red `"SALDO FLOAT PPOB KRITIS"` banner because `agent.float_ledger` starts at `0`, encounters blocking browser `window.confirm()` dialogs, and faces an overwhelming 11-tab `AdminWorkspace` with bare empty states. Chunk 2 neutralizes single-merchant identity into dynamic store settings and builds a frictionless Day-1 onboarding experience.

### 2. Dependencies & Prerequisites

- **Upstream Dependencies**: Chunk 1 (simplified header, accessible `ToastProvider`, dormant Agent UI).
- **Bridge to Chunk 3**: `core.store_settings` introduced here acts as the single-store configuration source in Chunk 2 and promotes cleanly into per-tenant/per-outlet settings in Chunk 3.

### 3. Exact Scope & Explicit Out-of-Scope

**Exact Scope:**

1. **Tenant Brand Neutralization across All Verified Hardcoded Locations**:
   - Introduce `core.store_settings` (migration `023_store_settings.sql` storing `store_name`, `store_subtitle`, `store_address`, `store_phone`, `qris_nmid`, `receipt_footer`, `ppob_enabled` boolean defaulting `false` for fresh UMKM installs while preserving `true` when existing `agent.transactions` or `agent.float_ledger` rows exist).
   - Provide a cached server/client store-profile reader (`/api/store-settings` GET/PATCH owner-only) and replace all hardcoded `"Warung Rafilah"` / single-merchant references across all **16 verified files** (15 files containing literal `"Warung Rafilah"` / `Warung_Rafilah`—including `app/app/page.tsx:513` `'WARUNG RAFILAH POS'` inside `handleReprint` test receipt and `app/app/api/print/route.ts`—plus `app/app/api/customers/[id]/send-debt-alert/route.ts` single-merchant webhook payload).
2. **Gate PPOB Float Alert (`app/app/api/agent/rebalance-status/route.ts`)**:
   - Gate `currentFloat < 200000` critical PPOB alert (`L73`, `L82–86`) and cash-vs-float ratio imbalance checks (`L95–107`) behind `store_settings.ppob_enabled === true`. Non-PPOB UMKM stores still receive physical cash-drawer low-cash alerts (`currentCash < 100000`, `L88–92`) without false `"SALDO FLOAT PPOB KRITIS"` alarms.
3. **First-Run UMKM Onboarding Checklist**:
   - Add a dismissible, progress-tracked onboarding card (visible to `owner` until completed or dismissed) covering 3 Day-1 milestones: (1) Lengkapi Profil Toko (`store_settings`), (2) Tambah/Impor Produk Pertama (or browse master catalog), (3) Buka Shift Pertama & Test Cetak Struk.
4. **Guided Empty States (`CartTable.tsx`, `AdminWorkspace.tsx`)**:
   - Upgrade `CartTable.tsx` `#cart-empty-state` (L364–373) with clear keyboard-first hints (`F7` scan/cari, `Alt+N` item non-barcode) and quick-start action for new stores with `0` catalog items.
   - Add actionable empty-state cards across `AdminWorkspace.tsx` tabs (Products, Discounts, Customers, Consignment, Procurement) with direct primary CTAs (`+ Tambah Produk`, `+ Buat Diskon`, `+ Tambah Pelanggan`).
5. **Migrate Blocking `window.confirm()` Calls to `ModalDialog` (`page.tsx`, `AdminWorkspace.tsx`)**:
   - Replace all 5 active `window.confirm()` / `confirm()` calls in the primary POS & Admin workspace (`app/app/page.tsx` L481 & L787 receipt print prompt—optionally auto-print or non-blocking confirm/toast action; `app/components/pos/AdminWorkspace.tsx` L357 consignment settlement, L502 discount deletion, L728 customer deactivation) with native top-layer `<ModalDialog>` confirmations or explicit non-blocking UI actions. (Note: `AgentWorkspace.tsx` L342 stays dormant until Chunk 5.)
6. **Group `AdminWorkspace` 11-Tab Surface**:
   - Reorganize the 11 tabs (`products`, `discounts`, `consignment`, `procurement`, `accounting`, `sessions`, `float`, `customers`, `adjust`, `convert`, `history`) into 3 progressive top-level domains (**Katalog & Stok**, **Pelanggan & Bon**, **Keuangan & Shift**) with sub-tabs, hiding `Kelola Saldo Agen` (`float`) unless `ppob_enabled === true`.

**Explicit Out-of-Scope:**

- Multi-tenant database schema (`core.tenants`, `tenant_id`, RLS) — Chunk 3.
- Self-serve SaaS signup or subscription billing — Chunk 4.
- Productized AaaS automation control plane or re-enabling `AgentWorkspace` — Chunk 5.
- Native app shells — Chunk 7.

### 4. Verified Affected Paths & Symbols

| Path | Verified Symbols / Line Ranges | Planned Role in Chunk 2 |
| :--- | :--- | :--- |
| `app/migrations/023_store_settings.sql` | **NEW** (`core.store_settings`) | Single-row store profile + `ppob_enabled` opt-in flag (`true` backfill if `agent.*` has rows, else `false`) |
| `app/app/api/store-settings/route.ts` | **NEW** (`GET`, `PATCH`) | Read/update store branding, receipt metadata, `ppob_enabled` (`owner`-only write) |
| `app/components/Layout/AppShell.tsx` | `#brand-title` / subtitle (L326–331) | Render dynamic `store_name` and `store_subtitle` from store settings |
| `app/app/login/page.tsx` | Lines L164, L179, L190, L292 | Replace `"Warung Rafilah"` with neutral Fahinex POS / configured `store_name` |
| `app/app/pos/reports/page.tsx` | Lines L323, L392 | Dynamic `store_name` in CSV export header and report `<h1>` |
| `app/components/mobile/MobileWorkspace.tsx` | Lines L129, L131 | Dynamic `aria-label` and `.mobile-brand-sub` |
| `app/app/layout.tsx` | `metadata.title`, `metadata.description` (L40–41) | Neutral Fahinex POS metadata / dynamic store title |
| `app/public/offline.html` | Line L76 (`.brand-sub`) | Neutral `"Fahinex POS · Data Tersimpan Offline"` or cached store label |
| `app/public/manifest.json` | Lines L3, L5 (`name`, `description`) | Neutral `"Fahinex POS"` UMKM PWA identity |
| `app/components/pos/QrisPaymentModal.tsx` | `#qris-nmid` (L101), `#qris-merchant-name` (L105–107), `#qris-merchant-address` (L108–110) | Inject `store_name`, `store_address`, and `qris_nmid` from store settings |
| `app/lib/print/bluetooth.ts` | `generateEscPosCommands` (L29–32) | Accept store profile fields (`store_name`, `store_address`, `store_phone`) instead of hardcoded `'WARUNG RAFILAH'` |
| `app/app/api/print/route.ts` | `buildRawReceiptText` (`STORE_NAME`, `STORE_ADDR`, `STORE_PHONE` L42–44) | Read receipt header dynamically from `core.store_settings` |
| `app/components/pos/admin/FinancialAccountingTab.tsx` | Lines L97, L121, L142 | Dynamic `store_name` in Excel/CSV headers and accounting subtitle |
| `app/components/pos/AdminWorkspace.tsx` | Tab list (`activeTab` L109, sidebar L962–1099), `confirm()` (L357, L502, L728), procurement WhatsApp text (L2266) | Group 11 tabs into 3 categories; hide `float` tab when `!ppob_enabled`; replace `confirm()` with `<ModalDialog>`; neutralize L2266 text |
| `app/components/pos/AIAssistant.tsx` | `WELCOME_TEXT` (L86–88) | Dynamic `store_name` greeting for Velo AI |
| `app/app/api/ai/command/route.ts` | Lines L51, L152, L275, L277, L460 | Inject `store_name` from `core.store_settings` into Velo system prompt and fallback responses |
| `app/app/api/customers/[id]/send-debt-alert/route.ts` | `POST` webhook call (L40–51) | Include `store_name` and `store_phone` in outbound n8n webhook payload; remove single-merchant assumption |
| `app/app/api/agent/rebalance-status/route.ts` | `GET` (`currentFloat` L70–73, PPOB alerts L82–86, L95–107) | Gate PPOB float alerts/ratio warnings behind `store_settings.ppob_enabled === true` |
| `app/app/page.tsx` | `window.confirm` (L481, L787), `handleReprint` test receipt `'WARUNG RAFILAH POS'` (L513) | Replace blocking `confirm()` receipt prompts with `<ModalDialog>` or toast action / auto-print setting; replace `'WARUNG RAFILAH POS'` mock item with `store_name` |
| `app/components/pos/CartTable.tsx` | `#cart-empty-state` (L365–373) | Guided empty state with Day-1 quick actions |

### 5. Fahinex Obsidian Black & `modern-web-guidance` Design Alignment

- **Fahinex Tokens**: Onboarding cards and grouped admin navigation use `--surface-container-low` (`#15171C` dark / `#EEF4F4` light), `--outline-variant` (`#262932` / `#D4E2E2`), and `--primary-container` (`#0D2B2B` / `#E0F2F2`) + `--on-primary-container` (`#5EEAD4` / `#044A4D`) for active step indicators.
- **No Legacy Drift**: Receipts, login, and onboarding cards use `FahinexLogo` (`horizontal` / `mark` / `print-safe`) and `Plus Jakarta Sans` + `Inter` + `JetBrains Mono`.
- **`modern-web-guidance`**: Confirmation dialogs migrate strictly to `ModalDialog` (`app/components/ui/ModalDialog.tsx`) using native `<dialog>` `showModal()`, `closedby`, `overscroll-behavior: contain`, and `aria-labelledby`. Admin tab groups use semantic `<nav>` + `aria-current="page"` and `<= 44px` coarse-pointer hit targets.

### 6. Objective Verification Criteria

1. Code search across `app/` for literal `"Warung Rafilah"` returns `0` hardcoded occurrences (only optional migration/seed fixture data).
2. Fresh database with `0` rows in `agent.float_ledger` and `ppob_enabled = false` calling `GET /api/agent/rebalance-status` returns `status !== 'critical'` when `currentCash >= 100000` (zero `"SALDO FLOAT PPOB KRITIS"` alert).
3. Zero `window.confirm(` calls remain in active UI paths (`app/app/page.tsx`, `app/components/pos/AdminWorkspace.tsx`).
4. `npm run lint -- --quiet`, `npm run typecheck`, `npm test`, `npm run build`, and `graphify update .` all exit `0`.

---

## Chunk 3: Multi-Tenant SaaS Data Model & PostgreSQL RLS Isolation

### 1. Objective & Business Rationale

Today the PostgreSQL database is structurally single-tenant: there is no `tenant_id` or `outlet_id` anywhere in `core.*`, `warung.*`, or `agent.*`; `core.users.username`, `warung.products.barcode` (`uq_products_barcode`), and `agent.daily_closing.closing_date` enforce global uniqueness; and `app/lib/transaction.ts` acquires a single DB-wide advisory lock (`pg_advisory_xact_lock(824731)`). Before opening self-serve UMKM registration (Chunk 4), data isolation must be enforced at the PostgreSQL engine level (`FORCE ROW LEVEL SECURITY`) so a bug in any API route or AI query can never leak or mutate another merchant's stock, sales, customers, or cash balances.

### 2. Dependencies & Prerequisites

- **Upstream Dependencies**: Chunk 2 (`core.store_settings` provides the initial store metadata to backfill into `core.tenants` / `core.outlets`).
- **Migration Continuity**: Follows `app/migrations/022_transaction_integrity.sql` and `023_store_settings.sql`, updating `app/scripts/assert-schema.mjs` and `app/app/api/health/route.ts` schema readiness checks.

### 3. Exact Scope & Explicit Out-of-Scope

**Exact Scope:**

1. **Tenant & Outlet Core Schema (Migrations `024+`)**:
   - Create `core.tenants` (`id`, `slug`, `name`, `plan_tier`, `status`, `created_at`), `core.outlets` (`id`, `tenant_id`, `name`, `address`, `phone`, `qris_nmid`, `ppob_enabled`, `is_default`, `created_at`), and `core.tenant_memberships` (`id`, `tenant_id`, `user_id`, `outlet_id`, `role`, `is_active`).
   - Seed/backfill a default tenant + outlet from existing `core.store_settings` so existing single-warung deployments upgrade seamlessly with zero data loss.
2. **Nullable-Then-Backfilled `tenant_id` & `outlet_id` Columns**:
   - Add `tenant_id` (and `outlet_id` on operational tables) across `core.users` (or memberships), `core.sessions`, `core.audit_logs`, `warung.products`, `warung.sales`, `warung.sale_items`, `warung.stock_movements`, `warung.customers`, `warung.debt_ledger`, `warung.cashier_sessions`, `warung.consignment_ledger`, `warung.discounts`, `warung.product_pricing_tiers`, `warung.product_conversion_map`, `warung.product_price_history`, `agent.transactions`, `agent.float_ledger`, `agent.daily_closing`, and `agent.digital_products` (system catalog vs tenant override).
   - Backfill all existing rows to the default `tenant_id`/`outlet_id`, then enforce `NOT NULL` + foreign keys.
3. **Tenant/Outlet-Scoped Unique Indexes & Views**:
   - Replace `uq_products_barcode` (`db/init/001_schema.sql` L81) with `UNIQUE (tenant_id, outlet_id, barcode)`.
   - Replace `agent.daily_closing.closing_date` global `UNIQUE` (L183) with `UNIQUE (tenant_id, outlet_id, closing_date)`.
   - Scope `core.users.username` uniqueness (`(tenant_id, username)` or email-based SaaS identity prepared for Chunk 4).
   - Update `warung.v_daily_summary` and `agent.v_daily_summary` (`db/init/001_schema.sql` L211–237) to group by `tenant_id, outlet_id`.
4. **PostgreSQL Row-Level Security (`FORCE ROW LEVEL SECURITY`) & Transaction Context (`lib/db.ts`, `lib/transaction.ts`)**:
   - Add an application non-superuser role (`pos_app` without `BYPASSRLS`) or enforce `FORCE ROW LEVEL SECURITY` on all tenant-owned tables with policies checking `tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid`.
   - Update `app/lib/db.ts` and `app/lib/transaction.ts` with `withTenantTransaction(tenantId, outletId, fn)` setting transaction-local `SELECT set_config('app.current_tenant_id', $1, true)` and `set_config('app.current_outlet_id', $2, true)`.
   - Scope the financial advisory lock in `app/lib/transaction.ts` (`pg_advisory_xact_lock(824731)` -> `pg_advisory_xact_lock(hashtext($tenantId))` or two-key `(824731, hashtext($tenantId))`) so Tenant A's checkout never serializes behind Tenant B's checkout!
5. **Tenant-Scoped Client Caches (`page.tsx`, `product-cache.ts`, `mobile-snapshot.ts`)**:
   - Scope `localStorage` keys in `app/app/page.tsx` (`pos-draft:${tenantId}:${outletId}:${userId}`, `pos-checkout:${tenantId}:${outletId}:${userId}`, `pos-receipt:${tenantId}:${outletId}:${userId}`, `pos_preferred_mode:${tenantId}:${userId}`).
   - Refactor `app/lib/cache/product-cache.ts` (`cachedProducts`, `barcodeMap`, `lastFetchedAt`) and `app/lib/mobile-snapshot.ts` to key caches by `${tenantId}:${outletId}` and clear on tenant/outlet switch or logout.
6. **Cross-Tenant Isolation Tests (`app/tests/integrity.test.ts`)**:
   - Extend `integrity.test.ts` with multi-tenant RLS tests verifying Tenant A cannot `SELECT`, `UPDATE`, or `DELETE` Tenant B's products, sales, customers, float balance, or sessions—including concurrent checkouts across two tenants.

**Explicit Out-of-Scope:**

- Self-serve merchant signup, billing webhooks, and dynamic capability RBAC — Chunk 4.
- AaaS API keys, outbound webhooks, and AI/n8n tenant routing — Chunk 5.
- PgBouncer external pooling & IndexedDB offline sync — Chunk 6.
- Native app wrappers — Chunk 7.

### 4. Verified Affected Paths & Symbols

| Path | Verified Symbols / Line Ranges | Planned Role in Chunk 3 |
| :--- | :--- | :--- |
| `db/init/001_schema.sql` | `core.users` (L29–34), `uq_products_barcode` (L81), `agent.daily_closing` (L183), `warung.v_daily_summary` (L211), `agent.v_daily_summary` (L226) | Reference baseline for additive migrations `024+` (preserve upgrade path tested by `verify-upgrade.mjs`) |
| `app/migrations/024_multi_tenant_core.sql` | **NEW** | `core.tenants`, `core.outlets`, `core.tenant_memberships`, default tenant backfill |
| `app/migrations/025_tenant_columns_and_indexes.sql` | **NEW** | Add & backfill `tenant_id`/`outlet_id`, replace `uq_products_barcode` & `closing_date` unique constraints, scope views |
| `app/migrations/026_rls_policies.sql` | **NEW** | `ENABLE` & `FORCE ROW LEVEL SECURITY` policies bound to `app.current_tenant_id` |
| `app/lib/db.ts` | `pool` / `db` (L4–22) | Add `withTenantDb(tenantId, outletId, fn)` helper wrapping `BEGIN`, `set_config(..., true)`, and `COMMIT`/`ROLLBACK` |
| `app/lib/transaction.ts` | `beginTransaction` (L5–8) | Parameterize advisory lock by `tenantId` (`pg_advisory_xact_lock(824731, hashtext(tenantId))`) + `set_config` |
| `app/lib/cache/product-cache.ts` | `cachedProducts`, `barcodeMap`, `refreshProductCache` (L12–48) | Partition in-memory cache by `${tenantId}:${outletId}` and expose `clearProductCache()` |
| `app/lib/mobile-snapshot.ts` | `saveMobileSnapshot`, `clearMobileSnapshot` | Namespace snapshot storage by `tenantId` + `outletId` |
| `app/app/page.tsx` | `pos-draft:*`, `pos-checkout:*`, `pos-receipt:*`, `pos_preferred_mode` | Scope client storage keys by `tenantId` + `outletId` + `userId` |
| `app/tests/integrity.test.ts` | `test('upgrade preserves existing rows...')` (L30–184) | Add Tenant A vs Tenant B RLS isolation, scoped barcode uniqueness, and non-blocking parallel tenant checkout tests |
| `app/scripts/assert-schema.mjs` & `app/app/api/health/route.ts` | Migration readiness check (`022_transaction_integrity.sql`) | Update target migration check to latest Chunk 3 migration |

### 5. Fahinex Obsidian Black & `modern-web-guidance` Design Alignment

- **Fahinex UI Continuity**: Add a subtle, non-intrusive active outlet badge/switcher in the Account/Store menu (`AppShell.tsx`) using `--surface-container-low` (`#15171C` dark / `#EEF4F4` light) and `--signal-teal` (`#14B8A6`) active indicator—only shown when a tenant owns `> 1` outlet so single-warung UX stays clutter-free.
- **`modern-web-guidance`**: Ensure tenant/outlet switching clears stale in-memory state (`clearProductCache()`, `clearMobileSnapshot()`) and sets `Cache-Control: private, no-store` (already enforced in `proxy.ts` L143) so shared browser sessions never leak cached JSON across tenants.

### 6. Objective Verification Criteria

1. `integrity.test.ts` passes both single-tenant upgrade preservation (`001` -> `026`) and strict cross-tenant RLS isolation tests on both PGlite and native PostgreSQL (`POS_TEST_DATABASE_URL`).
2. Two different tenants can insert identical barcodes (`899999900001`) and identical `agent.daily_closing.closing_date` rows without constraint collisions.
3. Queries executed without `app.current_tenant_id` set return `0` rows from `warung.*` and `agent.*` under the non-superuser app role.
4. `npm run lint -- --quiet`, `npm run typecheck`, `npm test`, `npm run build`, and `graphify update .` exit `0`.

---

## Chunk 4: SaaS Auth, Granular RBAC, Self-Serve Signup & Subscription Billing

### 1. Objective & Business Rationale

With database isolation guaranteed in Chunk 3, the platform needs multi-tenant authentication, self-serve UMKM onboarding, modern capability-based authorization, and recurring SaaS monetization. Currently `app/app/api/auth/login/route.ts` looks up global `core.users.username`, issues a single-store HS256 JWT `{ sub, username, full_name, role }`, and `app/lib/rbac.ts` hardcodes `'owner' | 'cashier' | 'agent_operator'`. Chunk 4 introduces tenant/outlet-scoped JWT claims, retires `'agent_operator'`, enables self-serve signup + staff invitations, and gates features by subscription plan entitlements paid via QRIS/payment-gateway webhooks.

### 2. Dependencies & Prerequisites

- **Upstream Dependencies**: Chunk 3 (`core.tenants`, `core.outlets`, `core.tenant_memberships`, RLS session GUCs).
- **Existing Payment Baseline**: Extends existing QRIS webhook validation pattern (`app/app/api/webhooks/qris/route.ts` and `agent.webhook_events`) for SaaS subscription invoices.

### 3. Exact Scope & Explicit Out-of-Scope

**Exact Scope:**

1. **Tenant/Outlet-Scoped Auth & `proxy.ts` Resolution**:
   - Extend JWT payload in `app/app/api/auth/login/route.ts` (L126–133) with `tenant_id`, `outlet_id`, `capabilities`, and `plan_tier`.
   - Update `app/proxy.ts` (L80–135) to verify active membership in `core.tenant_memberships` and tenant status (`active` / `grace_period`), strip spoofable headers (`x-user-id`, `x-user-role`, `x-tenant-id`, `x-outlet-id`), and inject verified `x-tenant-id` and `x-outlet-id`.
   - Support outlet switching (`POST /api/auth/switch-outlet`) issuing a fresh session token scoped to the target authorized outlet.
2. **Retire Legacy `'agent_operator'` & Introduce Granular Capability RBAC (`app/lib/rbac.ts`)**:
   - Migrate existing `'agent_operator'` users (`app/lib/rbac.ts` L3, `db/init/001_schema.sql` L34) via migration into standard `'cashier'` role + granular capability flags (`pos:sell`, `pos:discount`, `pos:void`, `inventory:write`, `reports:read`, `finance:read`, `staff:manage`, `aaas:ppob`, `aaas:ai`).
   - Add `requireCapability(req, capability)` and `requirePlanFeature(req, feature)` helpers alongside `requireRole`.
3. **Self-Serve UMKM Registration & Staff Invite Flow**:
   - Public `/signup` page + `POST /api/auth/signup` creating a new `core.tenants`, default `core.outlets`, `core.store_settings`, owner membership, and starting a trial subscription inside one atomic transaction.
   - Owner staff-management UI + invite-link/PIN setup (`POST /api/staff/invite`, `POST /api/auth/accept-invite`) scoped to the tenant.
4. **UMKM Plan Tiers, Entitlements & Subscription Billing**:
   - Define structured plan catalog (`core.subscription_plans`: **Starter UMKM**, **Pro Multi-Outlet**, **AaaS Add-on**) and tenant subscription ledger (`core.subscriptions`, `core.subscription_invoices`).
   - Implement subscription checkout + QRIS/payment-gateway webhook (`POST /api/billing/checkout`, `POST /api/webhooks/billing`) with signature verification, idempotent invoice settlement, and grace-period/read-only enforcement on expired accounts (never locking owners out of exporting their own data).

**Explicit Out-of-Scope:**

- Velo AI / n8n / WAHA / PPOB metering, tenant API keys, and outbound webhooks — Chunk 5.
- Cross-region PgBouncer or offline IndexedDB sync — Chunk 6.
- Native app store billing (Play Store / Apple IAP) — deferred with Chunk 7.

### 4. Verified Affected Paths & Symbols

| Path | Verified Symbols / Line Ranges | Planned Role in Chunk 4 |
| :--- | :--- | :--- |
| `app/app/api/auth/login/route.ts` | `POST` (L11–183), `lookup` query (L89), `payloadObj` (L126–133) | Resolve `tenant_id`/`outlet_id` from `core.tenant_memberships`, embed tenant/outlet/capability claims in JWT, support tenant-scoped login |
| `app/proxy.ts` | `PUBLIC_PATHS` (L7), `proxy` (L64–146), header stripping (L91–92), header injection (L133–134) | Add `/signup` & `/api/auth/signup` & `/api/webhooks/billing` to public routes; strip & inject `x-tenant-id`, `x-outlet-id`, `x-plan-tier` |
| `app/lib/rbac.ts` | `UserRole` (L3), `requireRole` (L5–16), `requireAuth` (L18–34) | Retire `'agent_operator'`; add `Capability`, `requireCapability`, `requirePlanFeature` |
| `app/migrations/027_saas_rbac_and_billing.sql` | **NEW** | Migrate `'agent_operator'` constraint/rows; add `core.staff_invites`, `core.subscription_plans`, `core.subscriptions`, `core.subscription_invoices` |
| `app/app/signup/page.tsx` & `app/app/api/auth/signup/route.ts` | **NEW** | Self-serve UMKM merchant signup + trial provisioning |
| `app/app/billing/page.tsx` & `app/app/api/webhooks/billing/route.ts` | **NEW** | Plan selection, QRIS/gateway subscription invoice status, idempotent webhook handler |
| `app/app/login/page.tsx` | Login form | Add tenant slug/email selector when needed and link to `/signup` |

### 5. Fahinex Obsidian Black & `modern-web-guidance` Design Alignment

- **Fahinex Tokens**: `/signup` and `/billing` mirror `app/app/login/page.tsx`'s Dominant Obsidian Black (`#070709` canvas, `#101114` cards, `#008080` primary CTA, `FahinexLogo variant="horizontal" tone="auto"`) and Light Mode toggle (`#F4F8F8` canvas, `#FFFFFF` cards).
- **`modern-web-guidance`**:
  - Forms use native HTML constraints, proper `autocomplete` attributes (`username`, `new-password`, `organization`, `tel`), inline `aria-describedby` field errors, and non-blocking `ToastProvider` feedback.
  - Pricing comparison cards obey WCAG 1.4.10 reflow at `320px` and use `tabular-nums` (`JetBrains Mono`) for IDR pricing tiers.

### 6. Objective Verification Criteria

1. `POST /api/auth/signup` provisions an isolated tenant, default outlet, owner user, and trial subscription; signing in immediately opens Chunk 2's Day-1 onboarding checklist with zero cross-tenant leakage.
2. `app/lib/rbac.ts` contains zero `'agent_operator'` references; legacy accounts migrated cleanly to `'cashier'` + capability flags.
3. Unentitled tenants calling Pro/AaaS-gated endpoints receive `403` `{ error: { code: 'plan_upgrade_required' } }`.
4. Duplicate billing webhook deliveries are idempotent (`200` with single invoice settlement).
5. `npm run lint -- --quiet`, `npm run typecheck`, `npm test`, `npm run build`, and `graphify update .` exit `0`.

---

## Chunk 5: AaaS (Agent/Automation-as-a-Service) & API/Webhook Productization

### 1. Objective & Business Rationale

The codebase already contains three high-value automation/agent pillars—**Velo AI** (`AIAssistant.tsx` + `/api/ai/command`), **WhatsApp/Workflow Automation** (`pos_n8n` + `pos_waha` + `/api/customers/[id]/send-debt-alert`), and the **PPOB Digital Agent Engine** (`agent.*` tables, `/api/agent/*`, dormant `AgentWorkspace.tsx`). Today these are hardcoded for a single local store. Chunk 5 turns them into a clean, **opt-in AaaS Control Plane** generating recurring add-on revenue without ever cluttering the default cashier counter UI.

### 2. Dependencies & Prerequisites

- **Upstream Dependencies**: Chunk 3 (tenant/outlet RLS isolation) and Chunk 4 (AaaS plan entitlements, `aaas:*` capabilities, subscription billing).
- **Existing Infrastructure Baseline**: `docker-compose.yml` (`pos_n8n`, `pos_waha`), `app/migrations/007_waha_debt_alert_workflow.sql`, `app/migrations/017_agent_digital_products.sql`.

### 3. Exact Scope & Explicit Out-of-Scope

**Exact Scope:**

1. **Opt-In AaaS Control Plane (Admin/Settings Surface Only)**:
   - Provide an owner-only **AaaS & Otomasi** hub inside `AdminWorkspace` (or `/pos/automation`) where entitled tenants toggle individual modules:
     - **Velo AI Operational Assistant** (`AIAssistant.tsx` + `/api/ai/command`, metered per-tenant token/prompt quota).
     - **WhatsApp & n8n Automations** (`pos_n8n` + `pos_waha` tenant-routed debt reminders, low-stock procurement alerts, daily closing summary digests).
     - **Optional PPOB Digital Agent Counter** (re-enables dormant `AgentWorkspace.tsx` + `AdminWorkspace` `float` tab + `api/agent/rebalance-status` PPOB alerts **only** for tenants who explicitly enable `ppob_enabled` + AaaS entitlement).
2. **Per-Tenant API Keys & Scoped External REST Endpoints**:
   - Create `core.api_keys` (hashed secret prefix + SHA-256 hash, `tenant_id`, `outlet_id`, scopes `catalog:read`, `sales:read`, `webhooks:manage`, `last_used_at`, `revoked_at`).
   - Authenticate machine clients via `Authorization: Bearer fhx_live_...` in `proxy.ts` / API gateway with strict tenant RLS binding and per-key rate limits (`app/lib/rate-limiter.ts`).
3. **Signed Outbound Webhooks & Async Job Queue**:
   - Create `core.webhook_endpoints` and `core.webhook_deliveries` (event types: `sale.completed`, `stock.low`, `debt.created`, `shift.closed`, `agent.tx_settled`).
   - Sign outbound payloads with per-endpoint HMAC-SHA256 (`X-Fahinex-Signature`, timestamp replay guard) and execute via PostgreSQL-backed async outbox worker with exponential backoff and dead-letter visibility in the AaaS Control Plane.
4. **Usage Metering & Quotas**:
   - Create `core.aaas_usage_ledger` tracking daily/monthly AI command count, WhatsApp notifications sent, and webhook deliveries against plan limits (`429` / soft-warning toast when approaching quota).
   - Remove hardcoded single-tenant n8n URL in `app/app/api/customers/[id]/send-debt-alert/route.ts` (L40) in favor of tenant-routed async AaaS job dispatch.

**Explicit Out-of-Scope:**

- Multi-region active-active clustering, PgBouncer tuning, and IndexedDB offline sync — Chunk 6.
- Native mobile/desktop app packaging — Chunk 7.

### 4. Verified Affected Paths & Symbols

| Path | Verified Symbols / Line Ranges | Planned Role in Chunk 5 |
| :--- | :--- | :--- |
| `app/components/pos/AgentWorkspace.tsx` | `AgentWorkspace` (L1–638) | Remains off by default; dynamically mounted only when tenant `ppob_enabled && hasFeature('aaas:ppob')` |
| `app/components/pos/AIAssistant.tsx` | `AIAssistant` (L90–466) | Show remaining tenant AaaS quota; disable cleanly when tenant lacks `aaas:ai` entitlement |
| `app/app/api/ai/command/route.ts` | `POST` | Enforce `aaas:ai` entitlement, `app.current_tenant_id` RLS, and meter usage into `core.aaas_usage_ledger` |
| `app/app/api/customers/[id]/send-debt-alert/route.ts` | `POST` (L6–67), hardcoded n8n URL (L40) | Enqueue tenant-scoped WAHA/n8n automation job instead of calling hardcoded single-tenant webhook URL |
| `app/app/api/agent/*` | All 9 routes (`closing`, `closings`, `daily-summary`, `float-balance`, `float-ledger`, `products`, `rebalance-status`, `transactions`, `transactions/[id]`) | Enforce `aaas:ppob` + `ppob_enabled` entitlement and tenant RLS |
| `app/lib/rate-limiter.ts` | `rateLimiter`, `enforceRateLimit` | Add tenant/API-key quota buckets |
| `app/migrations/028_aaas_control_plane.sql` | **NEW** | `core.api_keys`, `core.webhook_endpoints`, `core.webhook_deliveries`, `core.aaas_usage_ledger` |
| `app/app/api/v1/*` & `app/app/api/aaas/*` | **NEW** | Versioned external API routes, key management, webhook test/replay, usage endpoint |

### 5. Fahinex Obsidian Black & `modern-web-guidance` Design Alignment

- **Counter Isolation Principle**: Default cashier `AppShell.tsx` retains its Chunk 1 simplicity (`<= 6` owner / `<= 4` cashier header items). AaaS API keys, webhook logs, and quota meters live inside Admin/Settings (`AdminWorkspace` or `/pos/automation`).
- **Fahinex Tokens**: Webhook delivery status badges use `--success-container`/`--on-success-container`, `--warning-container`/`--on-warning-container`, and `--error-container`/`--on-error-container` with `JetBrains Mono` (`tabular-nums`) for timestamps, latency, and quota counters.
- **`modern-web-guidance`**: API key secret reveal uses a `<ModalDialog>` one-time copy flow with `aria-live="polite"` copy confirmation via `useToast()`; webhook tables use `.responsive-table-region` container queries.

### 6. Objective Verification Criteria

1. Tenants on Starter UMKM (without AaaS) never see `AgentWorkspace`, Velo AI quota errors, or PPOB float alerts, and direct API calls to `/api/agent/*` or `/api/ai/command` return `403`.
2. Enabling `aaas:ppob` on Tenant A activates PPOB without exposing it to Tenant B.
3. Outbound webhook payloads verify cleanly against `X-Fahinex-Signature` HMAC-SHA256; failed webhook targets retry with exponential backoff without blocking POS checkout latency.
4. API keys cannot access data outside their `tenant_id` (verified by RLS tests).
5. `npm run lint -- --quiet`, `npm run typecheck`, `npm test`, `npm run build`, and `graphify update .` exit `0`.

---

## Chunk 6: Cloud Observability, Ops, Offline Sync & Multi-Outlet Scaling

### 1. Objective & Business Rationale

Moving from single-PC Docker deployments to hundreds of concurrent UMKM outlets exposes real-world bottlenecks: `app/lib/db.ts` hard-caps connections at `max: 8` (`L15`), `scripts/backup-db-verified.sh` dumps one whole database locally, logs lack `tenant_id` / `request_id` correlation, and unstable warung internet causes missed sales when `navigator.onLine` flickers. Chunk 6 hardens cloud operations, pooling, disaster recovery, offline-first POS resilience, and optional Rust gateway acceleration.

### 2. Dependencies & Prerequisites

- **Upstream Dependencies**: Chunks 3–5 (multi-tenant RLS, SaaS billing, async AaaS outbox).
- **Existing Baseline**: `app/lib/db.ts`, `scripts/backup-db-verified.sh`, `app/tests/backup.test.ts`, `app/public/sw.js`, `app/rust/HANDOFF.md`.

### 3. Exact Scope & Explicit Out-of-Scope

**Exact Scope:**

1. **Structured Observability & Per-Tenant Metrics**:
   - Emit structured JSON logs (`timestamp`, `level`, `request_id`, `tenant_id`, `outlet_id`, `user_id`, `route`, `duration_ms`, `status`) across Next.js API routes and background workers.
   - Export Prometheus/OpenTelemetry metrics (`http_request_duration_ms`, `checkout_conflicts_total`, `rls_pool_wait_ms`, `aaas_job_lag_seconds`, `db_pool_active`).
   - Upgrade `/api/health` (`app/app/api/health/route.ts`) with readiness vs liveness probes and PgBouncer/migration version checks.
2. **PgBouncer & Connection Pool Scaling (`app/lib/db.ts`)**:
   - Externalize pool parameters (`PG_POOL_MAX`, `PG_POOL_MIN`, `PG_STATEMENT_TIMEOUT_MS`) from hardcoded `max: 8` (`app/lib/db.ts` L15).
   - Configure **PgBouncer in transaction pooling mode**, ensuring every tenant query runs inside `BEGIN ... SELECT set_config('app.current_tenant_id', ..., true) ... COMMIT` so transaction-scoped GUCs never leak across pooled backend connections.
3. **Tenant-Aware Verified Backup, Restore & Data Export (`scripts/backup-db-verified.sh`)**:
   - Extend `scripts/backup-db-verified.sh` for encrypted off-site object storage (S3-compatible) with automated periodic restore verification into an ephemeral PostgreSQL instance (`app/tests/backup.test.ts` invariants preserved).
   - Provide self-serve/ops tenant JSON/CSV export and single-tenant point-in-time recovery scripts.
4. **IndexedDB Offline Catalog & Idempotent `checkout_key` Sync**:
   - Upgrade `app/lib/cache/product-cache.ts` and `app/public/sw.js` with IndexedDB storage for catalog items, active discounts, and offline pending sales queue keyed by `${tenantId}:${outletId}:${checkout_key}`.
   - Automatically replay queued offline cash/manual sales to `POST /api/sales` upon reconnect, leveraging existing `checkout_key` idempotency (`app/tests/integrity.test.ts` L92–98) and surfacing reconciliation conflicts (e.g., insufficient stock) via `ToastProvider` + dedicated conflict modal.
5. **Optional Wave 2+ Rust Gateway Resumption (`app/rust/HANDOFF.md`)**:
   - Behind an explicit parity gate (extending the 335/335 replay harness in `app/rust/` with multi-tenant RLS headers and JWT claims), optionally resume Wave 2 (`/api/products/*` lookup `<150ms`) and hot read paths in Axum while keeping Next.js kill-switches intact.

**Explicit Out-of-Scope:**

- Native OS installers, WebView/Tauri/Capacitor shells, or native Bluetooth/USB drivers — Chunk 7.

### 4. Verified Affected Paths & Symbols

| Path | Verified Symbols / Line Ranges | Planned Role in Chunk 6 |
| :--- | :--- | :--- |
| `app/lib/db.ts` | `pool` config (`min: 2`, `max: 8`, `statement_timeout: 10000`, L5–19) | Make pool sizes env-configurable and PgBouncer transaction-pooling safe |
| `app/lib/transaction.ts` | `beginTransaction` (L5–8) | Guarantee transaction-local `set_config(..., true)` + tenant-scoped advisory lock across pooled connections |
| `app/lib/cache/product-cache.ts` | `refreshProductCache`, `searchProductsLocal` (L20–82) | Back in-memory cache with tenant-scoped IndexedDB persistence |
| `app/public/sw.js` & `app/public/offline.html` | Service worker & offline fallback | Cache app shell assets and route offline transactions to IndexedDB outbox |
| `app/app/api/sales/route.ts` | `POST` (`checkout_key` idempotency) | Preserve idempotent replay for offline-queued sales + return structured stock-conflict errors |
| `app/app/api/health/route.ts` | `GET` (L4–12) | Expose readiness, pool health, and migration version |
| `scripts/backup-db-verified.sh` & `app/tests/backup.test.ts` | Backup & `pg_restore --list` verification (L1–24) | Add off-site encrypted upload + tenant export/restore verification |
| `app/rust/HANDOFF.md` & `app/rust/` | Wave 1 (`proxy.ts`, `/api/health`, `/api/auth/*`, `/api/webhooks/qris`) | Optional Wave 2+ resumption gated by multi-tenant replay parity |

### 5. Fahinex Obsidian Black & `modern-web-guidance` Design Alignment

- **Offline Sync Status UI**: Rather than reviving the confusing permanent `#system-online-badge`, display offline queue status **only when `pendingOfflineCount > 0` or connection is lost** using a calm inline `.pos-operational-notice` (`role="status"`) or `ToastProvider` notification (`--warning-container` / `--on-warning-container`).
- **`modern-web-guidance`**: Background sync and IndexedDB reads run asynchronously off the critical input thread so barcode scanning (`useGlobalHotkeys.ts`) never drops keystrokes (<35ms threshold).

### 6. Objective Verification Criteria

1. Load test under PgBouncer transaction pooling (e.g., 50 concurrent tenants) completes with zero cross-tenant GUC leakage (`app.current_tenant_id` verified per transaction) and p95 checkout latency within SLO.
2. Simulated offline checkout -> reconnect replays exactly 1 sale per `checkout_key` (`integrity.test.ts` parity), and stock conflicts surface an actionable resolution UI without silent data loss.
3. Automated backup script passes `app/tests/backup.test.ts` plus automated restore verification on a clean PostgreSQL container.
4. `npm run lint -- --quiet`, `npm run typecheck`, `npm test`, `npm run build`, and `graphify update .` exit `0`.

---

## Chunk 7: Post-Feature-Complete Boundary: Native App Conversion (Explicitly Deferred)

### 1. Objective & Business Rationale

Converting Fahinex POS into native desktop/mobile apps prematurely creates dual maintenance, app-store release bottlenecks, and fractured UX while core SaaS/AaaS web workflows are still evolving. **Chunk 7 is strictly a post-feature-complete transition boundary**: it begins **only after Chunks 1–6 web features are complete, stabilized, and verified in production**. Once web APIs and offline IndexedDB sync are frozen, thin native shells unlock direct OS hardware integration (USB/Bluetooth thermal printing without browser gesture prompts, serial cash drawer kicks without Linux CUPS host workarounds, and reliable background barcode/camera access).

### 2. Dependencies & Prerequisites

- **Hard Gate**: Chunks 1–6 MUST all pass their Objective Verification Criteria and run stably in production.
- **Frozen Contracts**: Stable versioned REST/SSE APIs (`/api/v1/*`, `/api/sales/*`, `/api/print`), tenant-scoped IndexedDB/SQLite sync contract, and Fahinex v1.0 UI components.

### 3. Exact Scope & Explicit Out-of-Scope

**Exact Scope (Boundary Specification Only — Deferred):**

1. **Thin-Shell Evaluation & Selection**:
   - **Desktop Cashier (Windows / Linux)**: Evaluate **Tauri** thin shell wrapping the production web UI (or local sidecar cache) to replace manual Docker/browser kiosk setup at UMKM counters.
   - **Mobile Companion & Tablet POS (Android / iOS)**: Evaluate **Capacitor** or **PWA Trusted Web Activity (TWA)** wrapping `/mobile` and responsive `<640px` POS views.
2. **Hardware Capability Adapter Boundary**:
   - Define a clean `HardwareBridge` TypeScript interface in `app/lib/hardware/` so web builds use existing browser/server adapters while native builds plug in native OS drivers without rewriting POS business logic:
     - **Thermal Printing**: Abstract `app/lib/print/receipt.ts`, `app/lib/print/bluetooth.ts` (Web Bluetooth `000018f0-...` GATT), and `app/app/api/print/route.ts` (CUPS `lp`).
     - **Cash Drawer**: Abstract `CASH_DRAWER_DEVICE=/dev/usb/lp0` (`docker-compose.yml` L60, `/api/cash-drawer`) behind native USB/HID/serial ESC/POS kick commands.
     - **Barcode Scanner**: Abstract `html5-qrcode` camera modal (`CameraScannerModal.tsx`) + USB HID keyboard wedge (`useGlobalHotkeys.ts`) behind native MLKit/AVFoundation or raw USB HID listeners when available.

**Explicit Out-of-Scope:**

- **Zero implementation in Chunks 1–6**: No `src-tauri/`, `android/`, `ios/`, `@capacitor/*`, Electron, or React Native dependencies or build scripts may be added before the Chunk 7 gate opens.
- Rewriting POS business logic, cart math, or database rules in native languages (all domain rules stay in the shared web/API core).

### 4. Verified Affected Paths & Symbols

| Path | Verified Symbols / Line Ranges | Future Boundary Role (Post-Chunk 6 Only) |
| :--- | :--- | :--- |
| `app/lib/print/receipt.ts` | `printReceipt`, `ReceiptData` (L31–59) | Route print dispatch through `HardwareBridge` adapter (Web/CUPS vs Tauri/Capacitor native ESC/POS) |
| `app/lib/print/bluetooth.ts` | `generateEscPosCommands`, `printViaBluetooth` (L20–149) | Reuse pure ESC/POS byte builder `generateEscPosCommands` directly inside native Bluetooth/USB transport |
| `app/app/api/print/route.ts` | `buildRawReceiptText` (L38–223) | Remains server fallback for browser/PWA clients |
| `docker-compose.yml` | `CASH_DRAWER_DEVICE` (L60) | Replaced on native desktop by OS-level USB/serial cash-drawer adapter |
| `app/lib/keyboard/useGlobalHotkeys.ts` | `useGlobalHotkeys` (L42–277) | Continues handling HID barcode wedges inside Tauri WebView |

### 5. Fahinex Obsidian Black & `modern-web-guidance` Design Alignment

- **Unified Visual Parity**: Native shells render the identical Next.js/Tailwind Fahinex Obsidian Black (`#070709`) + Light Mode (`#F4F8F8`) UI (`app/app/globals.css`, `FahinexLogo.tsx`), adding only native safe-area insets (`env(safe-area-inset-top)`, `env(safe-area-inset-bottom)` already started in `globals.css` L243 & L369) and `print-safe` logo geometry (`FahinexLogo variant="print-safe"`).
- **Accessibility Continuity**: Native WebViews preserve `ToastProvider` (`popover="manual"` / fallback), `ModalDialog` (`<dialog>`), WCAG 1.4.4/1.4.10/1.4.12 zoom/reflow, and `prefers-reduced-motion`.

### 6. Objective Verification Criteria (Future Gate)

1. Gate Entry: Formal sign-off that Chunks 1–6 automated test suites (`lint`, `typecheck`, `npm test`, `npm run build`), RLS isolation tests, and production SaaS/AaaS SLOs are green.
2. Hardware Parity: Receipt printing (`58mm`/`80mm` ESC/POS), cash-drawer kick, and barcode scanning pass end-to-end on target Windows, Linux, and Android devices through the `HardwareBridge` adapter without altering core `/api/sales` ledger invariants.
3. Zero Regression: Web PWA and native shell share 100% of checkout, tax/discount, and offline `checkout_key` sync contracts.
