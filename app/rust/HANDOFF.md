# Session Handoff — Checkpoint 1 (Phase 1–2 & Wave 1 Complete)

## Current State
- **Waves completed**: Phase 0, Wave 0, Phase 1 (whole-app HTTP recording), Phase 2 (Axum front door), and **Wave 1** (`proxy.ts`, `/api/health`, `/api/auth/{login,logout,me}`, `/api/webhooks/qris`).
- **Whole-app replay**: **335/335 cases passed** (0 noise, exact status/headers/cookies/JSON bodies + PostgreSQL `db-dump` parity).
- **Fallback rate**: **90.4%** (`303/335`, down from `100.0%` baseline; all 32 Wave 1 cases answered natively in Rust).
- **Test DB container**: `pos_test_pg` (`postgres:16-alpine` on `127.0.0.1:5433`, DB `pos_test_record`, isolated from production `pgdata`).
- **Next milestone**: **Wave 2** — Products, Inventory & Master Catalog (14 routes under `/api/products/*` and `/api/check-master-product`), benchmark target `<150ms` on `GET /api/products/lookup`.

## What Is Done
- Wave 0 crates gated/tested: `sanitize-rs` (`gate` PASS, 2025/2025), `auth-rs` (`gate` PASS, 261/261), `pos-core` (`cargo test` 7/7 incl. `jwt.rs`), `pos-db` (`cargo test` 4/4).
- Wave 1 crate (`pos-http`) + Axum Front Door (`app/rust/app`):
  - `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test` **4/4 PASS** (0 `unsafe`).
  - Independent Wave 1 review findings applied (`Origin: ""` -> `Referer` fallback, `Host: ""`, trailing `?`, static image matcher, empty cookie/pin_hash guards).
  - Kill switches verified (`RUST_ANYTHING_UNIT_AUTH=original`, `RUST_ANYTHING_UNIT_HEALTH=original`, `RUST_ANYTHING_UNIT_QRIS_WEBHOOK=original`).

## Key Files & Next Skill
- Plan & claims: [MAP.md](MAP.md)
- Measured crate map: [PORT_MAP.md](PORT_MAP.md)
- Last replay report: [app-cases/replay-report.md](app-cases/replay-report.md)
- Decisions (ADRs 001–006): [DECISIONS.md](DECISIONS.md)
- Domain glossary: [GLOSSARY.md](GLOSSARY.md)
- Port rules: [RULES.md](RULES.md)
- Research notes: [research/next.md](research/next.md), [research/sqlx-postgres.md](research/sqlx-postgres.md), [research/zod-garde.md](research/zod-garde.md), [research/ai-regex.md](research/ai-regex.md)
- Load next: `rust-anything` skill (`whole-app.md` §5 + `SKILL.md`).
