# Port rules

Behavior the port must keep exactly, learned from corrections. Every agent prompt rust-anything writes includes these rules. Edit them by hand, or add one with `rust-anything rules --add`.

- Every financial mutation MUST execute BEGIN followed by SELECT pg_advisory_xact_lock(824731) before row locks.
- PostgreSQL sessions MUST set timezone='Asia/Jakarta' and statement_timeout=10000 with pool min=2, max=8.
- Represent PostgreSQL NUMERIC(12,2) monetary values with rust_decimal::Decimal and preserve exact JSON wire types (string vs number) returned by node-postgres.
- Preserve exact HTTP status codes, { error: { code, message } } envelopes (and legacy flat { error } in proxy.ts lines 85 and 111), and Indonesian validation/error messages byte-for-byte.
- Compile JS RegExp without /u using ASCII-only \\w/\\d/\\b and (?i-u) case-insensitivity, while keeping ECMAScript WhiteSpace+LineTerminator for \\s and JS .trim().
- Use UTF-16 code-unit offsets and lengths (src/utf16.rs) wherever JS String.prototype.slice/length semantics apply.
