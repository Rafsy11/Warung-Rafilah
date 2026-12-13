# Session Handoff — Checkpoint 0 (Wave 0 Complete)

## Current State
- **Wave completed**: Phase 0 (governance & primary-source research) + **Wave 0** (core server crates & napi-bridged pure utilities).
- **Whole-app replay / fallback rate**: Not yet recorded (pending Docker Desktop startup for isolated `postgres:16-alpine` `pos_test_record` DB).
- **Next milestone**: Phase 1 (`rust-anything app record app --http`) -> Phase 2 (`rust-anything app front-door app`) -> **Wave 1** (`proxy.ts` + `/api/health`, `/api/auth/{login,logout,me}`, `/api/webhooks/qris`).

## What Is Done
- `sanitize-rs`: `rust-anything gate` **PASS** (`2025/2025` exact, `607/607` held-out, 100% line coverage, 221 lines, independent review applied).
- `auth-rs`: `rust-anything gate` **PASS** (`261/261` exact + `--messages`, `96/96` held-out, 62 lines, `spawn_blocking` offload, independent review applied; `hashPin` kept in TS bridge due to random salt, DB writes preserve `pgcrypto` `$2a$12$`).
- `pos-core`: `cargo fmt` + `cargo clippy --all-targets -- -D warnings` + `cargo test` **6/6 PASS** (0 `unsafe`).
- `pos-db`: `cargo fmt` + `cargo clippy --all-targets -- -D warnings` + `cargo test` **4/4 PASS** (0 `unsafe`).
- Test DB hooks ready: `../../db/test-hooks/db-reset.mjs` & `../../db/test-hooks/db-dump.mjs` (strictly gated to `POSTGRES_DB` matching `/^pos_test_[a-z0-9_]+$/`).

## Immediate Blocker for Phase 1–2
- Docker Desktop (`dockerDesktopLinuxEngine`) is stopped and native Windows `postgres` is not installed. Start Docker Desktop to launch a disposable `postgres:16-alpine` container (`pos_test_record`), then run `app record app --http --db-reset "node ../db/test-hooks/db-reset.mjs" --db-dump "node ../db/test-hooks/db-dump.mjs"` and `app front-door app`.

## Key Files & Next Skill
- Plan & claims: [MAP.md](MAP.md)
- Measured crate map: [PORT_MAP.md](PORT_MAP.md)
- Decisions (ADRs 001–006): [DECISIONS.md](DECISIONS.md)
- Domain glossary: [GLOSSARY.md](GLOSSARY.md)
- Port rules: [RULES.md](RULES.md)
- Research notes: [research/next.md](research/next.md), [research/sqlx-postgres.md](research/sqlx-postgres.md), [research/zod-garde.md](research/zod-garde.md), [research/ai-regex.md](research/ai-regex.md)
- Load next: `rust-anything` skill (`whole-app.md` §3–5 + `SKILL.md`).
