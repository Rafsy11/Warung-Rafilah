# Fahinex POS — Figma Design System Specification (`/figma-use` Ready)

Dokumen ini menjadi cetak biru 1:1 antara kode UI [DESIGN.md](../../DESIGN.md) / [globals.css](../../app/app/globals.css) dan struktur file Figma yang mengikuti seluruh aturan Plugin API skill `figma-use` (`figma.createAutoLayout()`, Figma Variables dengan explicit `scopes`, `COMPONENT_SET` Light/Dark, dan canonical font loading).

> **Catatan Akses Figma MCP:** Saat ini akun Figma berada pada **Starter Plan (`seat: View`)**, sehingga mutasi langsung via `use_figma` terkena paywall Starter. Saat seat Edit/Dev aktif, seluruh koleksi variabel dan komponen di bawah ini dapat dieksekusi bertahap lewat `use_figma` tanpa merancang ulang struktur.

## 1. Variable Collection: `Fahinex Tokens` (`Dark` / `Light` Modes)

Setiap variabel wajib mengatur `variable.scopes` secara eksplisit (tidak pernah `ALL_SCOPES`) dan nilai warna dalam rentang `0–1` (`{ r, g, b }`, tanpa channel `a` di dalam objek `color`).

### 1.1 Surface & Border Tokens

| Variable Name | `Dark` Mode (Default) | `Light` Mode | Explicit `scopes` |
| :--- | :--- | :--- | :--- |
| `surface/canvas` | `#070709` | `#F8FAFC` | `["FRAME_FILL"]` |
| `surface/card` | `#101114` | `#FFFFFF` | `["FRAME_FILL", "SHAPE_FILL"]` |
| `surface/low` | `#15171C` | `#F1F5F9` | `["FRAME_FILL", "SHAPE_FILL"]` |
| `surface/high` | `#1D2027` | `#E2E8F0` | `["FRAME_FILL", "SHAPE_FILL"]` |
| `surface/dim` | `#0B0C0F` | `#F8FAFC` | `["FRAME_FILL", "SHAPE_FILL"]` |
| `border/subtle` | `#262932` | `#E2E8F0` | `["STROKE_COLOR"]` |
| `border/strong` | `#525866` | `#94A3B8` | `["STROKE_COLOR"]` |

### 1.2 Text & Brand Tokens

| Variable Name | `Dark` Mode (Default) | `Light` Mode | Explicit `scopes` |
| :--- | :--- | :--- | :--- |
| `text/primary` | `#F4F4F5` | `#0F172A` | `["TEXT_FILL"]` |
| `text/muted` | `#A1A1AA` | `#475569` | `["TEXT_FILL"]` |
| `brand/primary` | `#008080` | `#008080` | `["FRAME_FILL", "SHAPE_FILL", "STROKE_COLOR"]` |
| `brand/primary-hover` | `#0D9488` | `#044A4D` | `["FRAME_FILL", "SHAPE_FILL"]` |
| `brand/on-primary` | `#FFFFFF` | `#FFFFFF` | `["TEXT_FILL"]` |
| `brand/accent-text` | `#2DD4BF` (`10.9:1`) | `#006B6B` (`6.15:1`) | `["TEXT_FILL"]` |
| `brand/signal-teal` | `#14B8A6` | `#14B8A6` | `["STROKE_COLOR", "SHAPE_FILL"]` |
| `focus/ring` | `#14B8A6` (`7.81:1`) | `#008080` (`4.81:1`) | `["STROKE_COLOR"]` |
| `brand/primary-container` | `#0D2B2B` | `#E0F2F2` | `["FRAME_FILL", "SHAPE_FILL"]` |
| `brand/on-primary-container` | `#5EEAD4` | `#044A4D` | `["TEXT_FILL"]` |

### 1.3 Semantic Status & Login Art Tokens

| Variable Name | `Dark` Mode (Default) | `Light` Mode | Explicit `scopes` |
| :--- | :--- | :--- | :--- |
| `status/success` | `#34D399` | `#047857` | `["TEXT_FILL", "SHAPE_FILL", "STROKE_COLOR"]` |
| `status/success-container` | `#09261E` | `#DCFCE7` | `["FRAME_FILL", "SHAPE_FILL"]` |
| `status/on-success-container` | `#6EE7B7` | `#065F46` | `["TEXT_FILL"]` |
| `status/warning` | `#FBBF24` | `#B45309` | `["TEXT_FILL", "SHAPE_FILL", "STROKE_COLOR"]` |
| `status/warning-container` | `#2A1F0A` | `#FEF3C7` | `["FRAME_FILL", "SHAPE_FILL"]` |
| `status/on-warning-container` | `#FDE68A` | `#92400E` | `["TEXT_FILL"]` |
| `status/error` | `#F87171` | `#DC2626` | `["TEXT_FILL", "SHAPE_FILL", "STROKE_COLOR"]` |
| `status/error-container` | `#2F1215` | `#FEE2E2` | `["FRAME_FILL", "SHAPE_FILL"]` |
| `status/on-error-container` | `#FCA5A5` | `#991B1B` | `["TEXT_FILL"]` |
| `login/art/pane-bg` | `#0A1214` | `#D2E9E9` | `["FRAME_FILL"]` |
| `login/art/skin` | `#F5F8F9` | `#FFFFFF` | `["SHAPE_FILL"]` |
| `login/art/apron` | `#005758` | `#005C5D` | `["SHAPE_FILL"]` |
| `login/art/hair` | `#16232B` | `#0F1922` | `["SHAPE_FILL"]` |

### 1.4 Radius & Spacing Collection (`Fahinex Geometry`)

- **Radius (`scopes: ["CORNER_RADIUS"]`):** `radius/sm = 6`, `radius/md = 8`, `radius/lg = 12`, `radius/xl = 16`, `radius/2xl = 20`, `radius/full = 9999`.
- **Spacing (`scopes: ["GAP", "WIDTH_HEIGHT"]`):** `space/1 = 4`, `space/2 = 8`, `space/3 = 12`, `space/4 = 16`, `space/6 = 24`, `touch/min = 44`.

## 2. Typography Styles (Load via `figma.listAvailableFontsAsync()`)

| Text Style Name | Family | Weight | Size / Line-Height | Letter-Spacing | Usage |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `Heading/Display` | Plus Jakarta Sans | Bold | `36px / 40px` | `-2%` | Login H1 desktop |
| `Heading/Section` | Plus Jakarta Sans | Bold | `20px / 25px` | `-1.5%` | Modal & Page titles |
| `Heading/Card` | Plus Jakarta Sans | SemiBold | `14px / 18px` | `-1%` | Section & Card headers |
| `Body/Default` | Inter | Regular | `14px / 21px` | `0%` | Forms, notices, prose |
| `Body/Compact` | Inter | Medium | `12px / 16px` | `0%` | Table cells, controls |
| `Mono/Price-Hero` | JetBrains Mono | Bold | `28px / 34px` | `-2.5%` | Grand total, QRIS nominal (`tabular-nums`) |
| `Mono/KPI` | JetBrains Mono | Bold | `20px / 24px` | `-1%` | Report StatCard values |
| `Mono/Data` | JetBrains Mono | SemiBold | `12px / 16px` | `0%` | Barcodes, timestamps, row totals |

## 3. Component Sets (`COMPONENT_SET` Inventory)

Semua frame induk wajib menggunakan `figma.createAutoLayout()` dengan sizing `HUG` / `FILL` setelah `appendChild`:

1. **`Brand/FahinexLogo`** (`Variant=Horizontal | Mark | PrintSafe`, `Theme=Dark | Light`)
2. **`Control/Button`** (`Hierarchy=Primary | Secondary | Destructive | Ghost`, `Size=MD (40px) | LG (48px)`, `State=Default | Hover | Disabled | Loading | Focus` — `State=Focus` memakai outer ring offset `2px` terikat `focus/ring`)
3. **`Control/Input & Select`** (`Kind=Text | Numeric | CurrencyStepper | Select | CompositeGroup`, `State=Default | Focus | Error | Autofill` — **Single-Border Focus Contract**: `State=Focus` wajib memakai tepat 1 stroke `strokeAlign = 'INSIDE'`, `strokeWeight = 2` terikat `focus/ring` tanpa drop-shadow/outer-ring; `State=Error` memakai stroke `2px` terikat `status/error`; **`CurrencyStepper`** memakai `Rp` prefix + pemisah ribuan titik `id-ID` + tombol `−` / `+` kelipatan `Rp 50.000` + chip preset cepat, tanpa `<input type="number">` `±1`)
4. **`Feedback/Toast`** (`Tone=Info | Success | Warning | Error`)
5. **`Feedback/Skeleton`** (`Kind=StatCard | TableRow | WorkspaceTab`)
6. **`Navigation/TabItem`** (`Selected=False | True` — wajib menyertakan garis bawah `2.5px` `brand/signal-teal` untuk WCAG 1.4.1)
7. **`Overlay/ModalDialog` & `Overlay/BottomSheet`** (`Device=Desktop | Mobile` — bare muted header icon, radius `12px` modal / `14px` sheet, zero `backdrop-filter: blur`; dipakai seragam untuk Tambah Produk, Tambah Diskon, Tambah Pelanggan, Karyawan, dan Status Kas)
8. **`Commerce/QrisCard`** (`Variant=Direct | CashChange | Split` — hanya frame QR image memakai fill `#FFFFFF` quiet-zone; seluruh container luar terikat `surface/dim`, nominal memakai `text/primary`)
9. **`Analytics/MetricStrip`, `Analytics/PaymentMixBar`, & `Analytics/AccountingPnL`** (flat Stripe-style 3-column KPI strip tanpa PPOB, stack bar `Tunai / QRIS / Transfer`, serta tabel Laba Rugi single-rail gaya Xero dengan alignment `Δ = 0.00px`, subtotal band `-mx-2.5 px-2.5`, double-border total, dan memo konsinyasi terpisah di bawah total)
10. **`Illustration/LoginMerchant`** (`Theme=Dark | Light`, impor via `figma.createNodeFromSvg()` dengan grup semantik `#login-art-character` sebagai Mask Group `isMask = true`)

## 4. Target Figma Pages & Screens (`1440×900` Desktop & `390×844` Mobile)

- **Page 1 — `00 Foundations`**: Swatch matrix (`Dark` + `Light`), typography specimen, elevation/border discipline.
- **Page 2 — `01 Components`**: Semua 10 `COMPONENT_SET` di atas.
- **Page 3 — `02 Auth & Resilience`**: `/login` (60/40 split), `loading.tsx`, `error.tsx`, `not-found.tsx`.
- **Page 4 — `03 POS Counter`**: `/` Desktop (`CartTable` ritel murni tanpa Agen/PPOB + `PaymentPanel` + `Velo AI`), `/` Mobile (`BottomNav` native sheet + 44px touch qty), `QrisPaymentModal`.
- **Page 5 — `04 Admin & Reports`**: `AdminWorkspace` (3 domain + `Pengaturan Toko` dipin di footer terbawah sidebar dengan `border-t`; `DiscountsTab` modal-driven; `StockAdjustTab` 7:5 two-column workspace dengan Pratinjau Dampak Stok & Penyesuaian Terakhir), `/pos/reports` (`PaymentMixBar`, `MarginBar`, `@media print` frame, 100% ritel), `/mobile`.
