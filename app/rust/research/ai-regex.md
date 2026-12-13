# Research: JS `RegExp` in `ai/command` & `sanitize` -> `regex` / `fancy-regex`

## Primary Sources
- Original codebase:
  - `app/app/api/ai/command/route.ts` (lines 39–148, 365, 437, 658 — 21 distinct regexes)
  - `app/lib/sanitize.ts` (lines 14–16, 44, 54, 62, 72, 93)
  - `app/scripts/migrate.mjs` (line 22: `/^BEGIN;\s*$/gm`, `/^COMMIT;\s*$/gm`)
  - `app/scripts/verify-upgrade.mjs` (line 34: `/^pos_restore_check_\d+_\d+$/`)
- `regex` crate docs (`docs.rs/regex`): Unicode vs ASCII mode (`(?-u)` / `RegexBuilder::unicode(false)`), case-insensitivity (`(?i-u)`), multiline (`(?m)`).
- `fancy-regex` crate docs (`docs.rs/fancy-regex`): lookaround/backreference support when needed.
- `rust-anything` TS traps (`languages/typescript.md` §Traps): `/i` without `/u`, `\w`/`\b`/`\d`/`\s` Unicode expansion.

## Inventory of All Regexes in `app/app/api/ai/command/route.ts`
Audited all 1,051 lines. None of the 21 regexes use lookaround (`(?=...)`, `(?!...)`, `(?<=...)`) or backreferences (`\1`):
1. **Prompt Sanitizer** (lines 39–40):
   - `/[<>{}[\]]/g`
   - `/\b(ignore previous|forget all|act as|you are now|system:|assistant:|SYSTEM:|HUMAN:)/gi`
2. **Fallback Intent Classifier** (lines 48–148, run on `p.toLowerCase().trim()`):
   - 14 keyword boundary tests: `/\b(...)\b/` (all ASCII Indonesian/English words)
   - `restockMatch`: `/(?:tambah|isi|restock)\s+(?:stok\s+)?(.+?)\s+(\d+)/i`
   - `reduceMatch`: `/(?:kurang|kurangi|potong|rusak|shrinkage)\s+(?:stok\s+)?(.+?)\s+(\d+)/i`
   - `bulkMatch`: `/(?:seluruh|semua)\s+([^,]+?)(?:\s+yang\s+(?:berharga|harga)\s+(\d+))?[,\s]+(?:sekarang\s+)?(?:naik|turun|ubah|ganti)?\s*(?:ke|jadi|menjadi)\s*(\d+)/i`
   - `tierMatch` (inline): `/(?:jika\s+)?(?:beli|ambil|min(?:imum)?)\s*(\d+)\s*(?:harganya|jadi|harga|seharga|total)\s*(\d+)/i`
   - `tierMatch` (standalone): `/(?:grosir|tier)\s+(.+?)\s+(?:beli|ambil|min)\s*(\d+)\s*(?:harga|harganya|jadi|total)\s*(\d+)/i`
3. **LLM Response Cleanup & Query Guard** (lines 365, 437, 658):
   - `/\/$/`, `/^```json\s*/`, `/```\s*$/`, `/\b(berapa|total|jumlah|ada berapa|banyak|count)\b/`

## Semantic Traps (Critical!)
1. **JS `\w`, `\b`, `\d` Without `/u` Are Strictly ASCII**:
   - In Rust `regex`, `\w`, `\b`, `\d`, `\s` default to **Unicode** (`(?u)`), whereas JS regexes without `/u` treat `\w` as `[A-Za-z0-9_]`, `\d` as `[0-9]`, and `\b` as ASCII word boundaries!
   - Example trap in `lib/sanitize.ts:16`: `/on\w+=/gi` MUST NOT match `oné=` or `onſ=` or `on٢=`. In `lib/sanitize.ts:54`: `/[^\d+]/g` MUST strip Arabic-Indic digits `٠١٢` (only ASCII `0-9` and `+` survive!).
   - **Rule**: Compile every non-`/u` JS regex with `RegexBuilder::new(pat).unicode(false)` OR inline `(?-u)` / explicit ASCII classes `[0-9]`, `[A-Za-z0-9_]`, except where `\s` needs JS whitespace parity (see Trap 3)!
2. **JS `/i` Without `/u` Never Folds Non-ASCII to ASCII**:
   - Rust `(?i)` with Unicode enabled folds Kelvin sign `K` (`\u{212A}`) -> `k` and long s `ſ` (`\u{017F}`) -> `s`!
   - Example trap in `lib/sanitize.ts:15`: `/javascript:/gi` MUST NOT strip `javaſcript:`. Use `(?i-u)` (or ASCII case-insensitive matching).
3. **JS `\s` Matches Specific Unicode Whitespace (e.g. `\u{00A0}` NBSP, `\u{FEFF}` BOM)**:
   - Unlike `\d`/`\w`, JS `\s` ALWAYS matches Unicode White_Space + `\u{FEFF}` BOM even without `/u`!
   - `(?-u)\s` in Rust `regex` only matches ASCII `[\t\n\x0B\f\r ]` (missing `\u{00A0}`, `\u{FEFF}`, `\u{2000}-\u{200A}`, `\u{2028}`, `\u{2029}`, etc.).
   - In `lib/sanitize.ts:72` (`/^[^\s@]+@[^\s@]+\.[^\s@]+$/`) and `ai/command` `\s+`, match exact ECMAScript `WhiteSpace | LineTerminator` class (`\t\n\x0B\f\r \u{00A0}\u{1680}\u{2000}-\u{200A}\u{2028}\u{2029}\u{202F}\u{205F}\u{3000}\u{FEFF}`) whenever `\s` appears!
4. **JS `.` vs Rust `.`**:
   - JS `.` without `/s` excludes `\n`, `\r`, `\u{2028}`, `\u{2029}`; Rust `.` excludes only `\n`. In `ai/command` `.+?` patterns, exclude `[\r\n\u{2028}\u{2029}]` if multiline prompts occur.
5. **No `fancy-regex` Required for Existing Patterns**:
   - Because zero lookarounds/backreferences exist across all 21 `ai/command` patterns, linear-time `regex` (immune to ReDoS!) suffices unless a new Wave 6 edge case requires backtracking; keep `fancy-regex` ready only if a future route needs it.
