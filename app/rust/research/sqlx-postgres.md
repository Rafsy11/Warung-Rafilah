# Research: `pg` (node-postgres) + `bcryptjs` -> `sqlx` 0.8 + `rust_decimal` + `bcrypt`

## Primary Sources
- Original codebase: `app/lib/db.ts`, `app/lib/transaction.ts`, `app/lib/debt.ts`, `app/lib/audit-logger.ts`, `app/lib/auth.ts`, `app/scripts/migrate.mjs`, `app/scripts/verify-upgrade.mjs`, `app/scripts/reset-admin-pin.mjs`.
- `sqlx` 0.8 docs (`docs.rs/sqlx/0.8`): `postgres::PgPoolOptions`, `PgPoolOptions::after_connect`, `PgConnectOptions`, `Transaction`, `Executor::execute`, `rust_decimal` type mapping.
- `rust_decimal` docs (`docs.rs/rust_decimal`): `Decimal`, `serde` string/float serialization modes.
- `bcrypt` docs (`docs.rs/bcrypt`): `hash(password, 12)`, `verify(password, hash)`.
- PostgreSQL 16 docs: `pg_advisory_xact_lock`, `pg_advisory_lock`, `SET timezone`, `SET statement_timeout`.

## Architecture Mapping
1. **Connection Pool Parity (`app/lib/db.ts`)**:
   - `PgConnectOptions::new().host(...).port(...).username(...).password(...).database(...)` matching env vars (`PGHOST || "localhost"`, `PGPORT || 5432`, `POSTGRES_USER || "pos_admin"`, `POSTGRES_PASSWORD` [required in `NODE_ENV=production`, else `"pos_password_123"`], `POSTGRES_DB || "pos_production"`).
   - `PgPoolOptions::new().min_connections(2).max_connections(8).idle_timeout(Duration::from_secs(30)).acquire_timeout(Duration::from_secs(5))`
   - `.after_connect(|conn, _meta| Box::pin(async move { conn.execute("SET timezone = 'Asia/Jakarta'; SET statement_timeout = 10000;").await?; Ok(()) }))`.
2. **Financial Lock Protocol (`app/lib/transaction.ts`)**:
   - Every financial write starts `let mut tx = pool.begin().await?;` followed immediately by `sqlx::query("SELECT pg_advisory_xact_lock(824731)").execute(&mut *tx).await?;`.
   - Advisory lock releases automatically on `tx.commit()` or `tx.rollback()` / drop.
3. **Monetary Precision (`NUMERIC(12,2)`)**:
   - Enable `sqlx` features: `["postgres", "runtime-tokio", "tls-rustls", "rust_decimal", "chrono", "uuid", "json"]`.
   - Decode `NUMERIC` columns into `rust_decimal::Decimal` for exact arithmetic (`remaining = current_debt - amount`).
4. **Password Hashing (`app/lib/auth.ts` + `reset-admin-pin.mjs`)**:
   - `bcryptjs` generates `$2b$12$...` (or `$2a$12$...` from PostgreSQL `pgcrypto` `gen_salt('bf', 12)`).
   - Rust `bcrypt::verify(pin, hash)` accepts `$2a$`, `$2b$`, and `$2y$` prefixes transparently; `bcrypt::hash(pin, 12)` produces `$2b$12$...` compatible with `bcryptjs.compare` and PostgreSQL `crypt()`.
   - Run `bcrypt::hash` / `bcrypt::verify` inside `tokio::task::spawn_blocking` so cost-12 CPU work never blocks Tokio worker threads.
5. **Multi-Statement Migration Execution (`app/scripts/migrate.mjs`)**:
   - `sqlx::raw_sql(&sql).execute(&mut *tx).await` runs multi-statement `.sql` migration scripts (matching `pg` simple query protocol used by `client.query(sql)`), unlike `sqlx::query()` which prepares a single statement!

## Semantic Traps
- **`node-postgres` Serializes `NUMERIC` and `BIGINT` as JSON Strings**: In JS `pg`, `SELECT current_debt, count(*) ...` returns strings (`"15000.00"`, `"42"`), whereas `INTEGER` returns numbers (`42`). Many API routes return raw `result.rows` directly via `NextResponse.json(...)`! In Rust, `Decimal` serializes as a string by default with `rust_decimal/serde-str` (matching `pg`), OR must be explicitly formatted with scale matching PostgreSQL (`NUMERIC(12,2)` -> `"15000.00"`, `Decimal::to_string()` preserves PostgreSQL scale!). Always verify JSON wire types (string vs number) against recorded cases.
- **Prepared vs Raw SQL in `migrate.mjs`**: Migration files contain multiple `;`-separated DDL/DML statements. Use `sqlx::raw_sql`, NOT `sqlx::query`. Also keep stripping `^BEGIN;\s*$` and `^COMMIT;\s*$` lines (multiline `(?m)`).
- **Zero-Allocation `pg_advisory_lock(824730)` Session Affinity**: Session-level `pg_advisory_lock(824730)` in `migrate.mjs` MUST lock and unlock on the SAME `PgConnection` (`let mut conn = pool.acquire().await?`), never across separate pool borrows!
- **`bcryptjs` Invalid Hash Behavior**: `bcryptjs.compare(pin, invalidHash)` resolves to `false` (does not reject) on malformed hashes; Rust `bcrypt::verify` returns `Err(BcryptError::InvalidHash)`. Map `InvalidHash` -> `Ok(false)` to match `bcryptjs` unless original throws.
