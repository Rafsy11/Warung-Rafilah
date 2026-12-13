# Research: Zod v4 (`zod@^4.4.3`) -> `serde` + Explicit Indonesian Validation (`garde` / Custom Validators)

## Primary Sources
- Original codebase (`10` files importing `zod`):
  - `app/lib/validation.ts` (`loginSchema`, `productCreateSchema`, `productUpdateSchema`, `saleItemSchema`, `createSaleSchema`, `agentTransactionSchema`, `stockAdjustmentSchema`, `floatAdjustmentSchema`, `validateRequest`)
  - `app/lib/product-write.ts` (`productFields`)
  - `app/app/api/sales/route.ts`
  - `app/app/api/products/lookup/route.ts`
  - `app/app/api/products/quick-add/route.ts`
  - `app/app/api/customers/quick-add/route.ts`
  - `app/app/api/discounts/route.ts`
  - `app/app/api/discounts/[id]/route.ts`
  - `app/app/api/agent/transactions/route.ts`
  - `app/app/api/agent/transactions/[id]/route.ts`
- `serde` / `serde_json` docs (`docs.rs/serde`, `docs.rs/serde_json`).
- `garde` docs (`docs.rs/garde`): `Validate`, custom validators, regex feature behavior.
- `rust-anything` TS traps (`languages/typescript.md`): `NaN`/`Infinity` handling, integer checks, `undefined` vs `null`, regex `/u` differences.

## Architecture Mapping
1. **Why Raw `serde` Deserialization Is Not Enough**:
   - In `lib/validation.ts`, `validateRequest(schema, data)` accepts `unknown` JSON (`serde_json::Value`) and returns `{ success: true, data }` or `{ success: false, error: firstIssue.message }`.
   - When a field has the wrong JSON type (e.g., `username: 123` or missing `username`), Zod v4 emits its built-in English message (e.g. `Invalid input: expected string, received number` / `Invalid input: expected string, received undefined`), whereas when type matches and constraints fail (length, regex, min, max, int, uuid, enum), Zod emits the exact Indonesian string defined in `lib/validation.ts` (e.g. `'Username minimal 3 karakter'`, `'Barcode tidak valid'`, `'Payment method tidak valid'`).
   - Deserializing directly into a typed Rust struct via `axum::Json<T>` would fail early with Axum's `422 Unprocessable Entity` instead of the route's `400 Bad Request` + `{ error: { code, message } }`!
2. **Recommended Pattern**:
   - Parse request bodies as `serde_json::Value` (or custom Axum extractor returning `400` on invalid JSON), then validate field-by-field in exact Zod schema declaration order so `issues[0].message` matches Zod v4's first issue identically!
   - Use `garde` or typed validated domain structs **after** or alongside field-order validators where exact Zod v4 issue messages are preserved.
3. **Field-Level Semantics in `lib/validation.ts` & `lib/product-write.ts`**:
   - `z.string().min(1).max(200).trim()` vs `z.string().trim().min(1).max(64)`:
     - **ORDER MATTERS!** In `productCreateSchema.name`, `.min(1).max(200).trim()` checks length BEFORE trimming (a string of 3 spaces passes `.min(1)` and outputs `""`), whereas `productFields.barcode` has `.trim().min(1).max(64)` which trims BEFORE checking `.min(1)`!
   - `z.string().uuid(...)`: Zod v4 uses RFC 4122/9562 strict UUID format (version 1–8 + variant `[89abAB]`, OR nil/max UUID `00000000-...`/`ffffffff-...`). Must test exact Zod v4 `z.string().uuid()` behavior during `record`!
   - `z.number().int(...)`: JS `Number.isSafeInteger(n)` (or `n.fract() == 0.0 && n.is_finite()`). Remember JSON `1.0` equals integer `1` in JS!
   - `z.number().min(0)`: In JS, `NaN` fails type check (`expected number, received NaN`) and `Infinity` fails `.finite()` / Zod v4 `z.number()` rejects `NaN`/`Infinity` by default!
   - `productFields.nearest_expiry_date`: `.nullable().optional().transform(val => !val ? null : (val.match(/^(\d{4}-\d{2}-\d{2})/)?.[1] ?? null))` — note empty string `""` becomes `null` because `!val` is truthy!

## Semantic Traps
- **Zod v4 vs Zod v3 Error Messages**: `app/package.json` uses `zod@^4.4.3`. Zod v4 changed default invalid-type wording from `"Expected string, received number"` (v3) to `"Invalid input: expected string, received number"` (v4) and `z.enum(..., { message })`. Always verify against recorded Node output from `rust-anything record`!
- **String Length in JS vs Rust**: JS `.min()`/`.max()` counts UTF-16 code units (`str.length`), NOT UTF-8 bytes (`s.len()`) or Unicode scalar values (`s.chars().count()`). Use `s.encode_utf16().count()` for exact parity on emojis/non-BMP chars!
- **Regex Character Classes**: JS `/^[a-zA-Z0-9_-]+$/`, `/^[a-zA-Z0-9-]+$/`, `/^(\+62|62|0)[0-9]{9,12}$/` use explicit ASCII ranges — safe in `regex::Regex` without Unicode class surprises.
- **`.partial()` (`productUpdateSchema`)**: Every field becomes optional (`undefined` allowed), while `null` is STILL rejected unless `.nullable()` is set.
