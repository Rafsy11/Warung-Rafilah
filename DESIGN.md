---
name: Fahinex POS Design System
description: Enterprise craft Obsidian Black dark-first design system with Neutral Slate Light Mode and disciplined Fahinex Teal accents for UMKM SaaS & AaaS POS operations.
colors:
  primary: "#008080"
  accent-text-dark: "#2DD4BF"
  accent-text-light: "#006B6B"
  signal-teal: "#14B8A6"
  deep-anchor: "#044A4D"
  neutral-bg: "#070709"
  surface: "#101114"
  surface-low: "#15171C"
  surface-high: "#1D2027"
  outline: "#262932"
  light-bg: "#F8FAFC"
  light-surface: "#FFFFFF"
  light-outline: "#E2E8F0"
  success: "#34D399"
  warning: "#FBBF24"
  error: "#F87171"
typography:
  heading:
    fontFamily: "Plus Jakarta Sans, system-ui, sans-serif"
    fontWeight: 700
    letterSpacing: "-0.02em"
  display:
    fontFamily: "JetBrains Mono, monospace"
    fontSize: "1.25rem"
    fontWeight: 700
    lineHeight: 1.2
  body:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 600
  fonts:
    - Plus Jakarta Sans
    - Inter
    - JetBrains Mono
rounded:
  sm: "6px"
  md: "8px"
  lg: "12px"
  xl: "16px"
  2xl: "20px"
  full: "9999px"
spacing:
  base: "4px"
  gutter: "16px"
  margin-edge: "24px"
---

# Design System: Fahinex POS (Brand Identity v1.2 — Enterprise Craft)

## 1. Overview

**Creative North Star: "Obsidian Counter Clarity — Fahinex v1.2 (Enterprise Craft)"**

Fahinex POS menggunakan pendekatan **Dominant Obsidian Black** (dark-first dengan toggle **Neutral Slate Light Mode** `#F8FAFC` / `#FFFFFF` / `#E2E8F0`) dipadukan aksen disiplin **Fahinex Core Teal (`#008080`)** dan **Accent Text adaptif (`#2DD4BF` dark / `#006B6B` light)**. Dirancang setara standar enterprise produksi (Linear, Stripe, Square POS, Shopify POS, Vercel): zero AI-slop, aksen warna ketat hanya pada 1 CTA primer per layar, KPI strip datar tanpa kotak ikon berwarna, navigasi aktif monokrom netral, dan 100% WCAG AA (`>=4.5:1`) di Dark maupun Light Mode.

## 2. Colors

### Brand & Accents
- **Core Teal (`#008080`)**: Eksklusif untuk latar tombol CTA primer (`bg-primary text-on-primary`, `4.77:1`) dan focus ring Light Mode (`--focus-ring`, `4.81:1`). **Jangan gunakan `text-primary` di permukaan gelap Obsidian** (`3.01–3.99:1` gagal AA).
- **Accent Text (`--accent-text`)**: `#2DD4BF` di Dark Mode (`10.9:1`) dan `#006B6B` di Light Mode (`6.15:1`) untuk tautan atau teks beraksen; angka harga, subtotal, dan `<kbd>` wajib memakai `text-on-surface` (`17.5:1`).
- **Signal Teal (`#14B8A6`)**: Focus ring Dark Mode (`--focus-ring`, `7.81:1`) dan indikator tab aktif (`border-block-end`).
- **Deep Anchor (`#044A4D`)**: Hover primer Light Mode dan permukaan aksen terkendali.

### Dominant Obsidian Black Surfaces (Default Dark Mode)
- **Canvas (`#070709`)**: Latar dasar aplikasi.
- **Surface Lowest / Card (`#101114`)**: Kartu utama, modal `<dialog>`, panel pembayaran, sidebar admin.
- **Surface Low (`#15171C`)**: Header bar, kolom sekunder, grup input.
- **Surface High (`#1D2027`)**: Hover state, active tab/nav monokrom netral, dan elemen terangkat.
- **Outline Variant (`#262932`)**: Garis batas halus 1px untuk pemisahan tonal tanpa shadow berat.

### Neutral Slate Light Mode Surfaces (Opt-in Toggle)
- **Canvas (`#F8FAFC`)**, **Card (`#FFFFFF`)**, **Surface Low (`#F1F5F9`)**, **Surface High (`#E2E8F0`)**, **Outline (`#E2E8F0`)**, **On-Surface (`#0F172A`)**, **Success (`#047857`)**, **Warning (`#B45309`)**, **Error (`#DC2626`)**.

## 3. Typography & Anti-AI-Slop Invariants

- **Brand & Headings**: `Plus Jakarta Sans` (`600`/`700`, tracking `-0.02em`). Maksimal `font-bold (700)` — **dilarang `font-black (900)` atau `font-extrabold (800)`**.
- **UI Body & Controls**: `Inter` (`400`–`600`). Seluruh label, judul tabel, dan tombol memakai **Sentence case** (dilarang `uppercase tracking-wider` / ALL-CAPS pada label, badge, atau tombol CTA).
- **Numbers, Currency & Barcodes**: `JetBrains Mono` (`tabular-nums slashed-zero`) untuk semua nominal Rp, kembalian, stok, dan barcode. Ukuran teks terkecil di seluruh UI adalah `11px` (`text-[11px]`) — **nol `text-[9px]` atau `text-[10px]`**.
- **Anti-AI-Slop Rules**:
  - **One Teal CTA per View**: Tab aktif, segmented control, sidebar aktif, metode bayar terpilih, dan menu utilitas memakai state monokrom netral (`bg-surface-container-high` / `bg-surface-container-highest` + `text-on-surface`) agar CTA utama (`Bayar`, `Simpan`, `Tambah`, `Ekspor CSV`) tetap menonjol jelas.
  - **Zero Icon-in-Colored-Box & Flat KPI Strips**: KPI memakai strip horizontal datar bertipe Stripe (`divide-x divide-outline-variant`, nol icon box berwarna, nol `shadow-inner`, nol `border-l-3` stripe dekoratif).
  - **Zero Hardcoded Rainbow Tailwind Colors**: Dilarang `text-emerald-*`, `bg-emerald-*`, `text-amber-*`, `bg-amber-*`, `text-sky-*`, `text-violet-*`, atau `backdrop-blur-*` dekoratif. Gunakan hanya semantic tokens (`--success`, `--warning`, `--error`, `--accent-text`).
  - **Zero Scale-Bounce & Single-Checkmark Toasts**: Dilarang `active:scale-*` / `hover:scale-*` pada tombol atau checkbox; toast sukses tidak menambahkan prefiks `'✓ '` mentah (ikon `<CheckCircle2 />` ditangani `ToastProvider`).
  - **Single `<main>` Landmark**: Tepat satu `<main>` per halaman aktif di seluruh workspace dan modal.

## 4. Components & Modern Web Standards

- **Logo (`FahinexLogo.tsx`)**: *The Sculpted F* flat solid vector (`viewBox="0 0 100 100"`), zero shadows/glows/gradients, tersedia varian `horizontal`, `mark`, dan `print-safe`.
- **Modals & Sheets (`ModalDialog.tsx`, `ConfirmDialog.tsx`, `BottomNav.tsx`, `AIAssistant.tsx`)**: Native `<dialog>` top-layer (`showModal()` untuk modal & mobile sheet, `show()` top-overlay desktop untuk Velo AI), `closedby="any"` / `"none"`, `@starting-style` + `allow-discrete`, serta `overscroll-behavior: contain` (zero `window.alert` / `window.confirm` dan zero overlay `fixed inset-0` manual). Dipakai konsisten untuk seluruh alur buat/edit (Produk, Diskon, Pelanggan, Karyawan, Status Kas).
- **Menus & Selects (`AppShell.tsx`, `.fahinex-popover-menu`, `.fahinex-select`)**: Menu header memakai `popover="manual"` + CSS Anchor Positioning (`@supports (position-area: block-end)`, `position-try-fallbacks: flip-block, flip-inline`) dengan fallback aman non-anchor; kontrol `<select>` memakai progressive enhancement `appearance: base-select` + `::picker(select)` bertoken Fahinex.
- **Toast Notifications (`ToastProvider.tsx`)**: Container `popover="manual"` top-layer dengan `ariaNotify()` + fallback `.sr-only` live region, pause saat hover/focus, dan antrean supresi ketika modal terbuka.
- **QRIS Payment Modal (`QrisPaymentModal.tsx`)**: Permukaan adaptif Obsidian/Light (`bg-surface-dim` + `border-outline-variant`), quiet-zone putih (`bg-white p-3`) **hanya pada kotak gambar QR**, tombol aksi primer Core Teal `#008080` + teks putih (`4.77:1` WCAG AA), serta sentence case profesional.
- **Resilience & Loading States (`loading.tsx`, `error.tsx`, `not-found.tsx`, `Skeleton.tsx`)**: Seluruh rute App Router memiliki fallback loading, error boundary, dan 404 bertema Fahinex Obsidian; panel data memakai `.fahinex-skeleton` shimmer (`prefers-reduced-motion` aware) menggantikan spinner kosong.
- **Reports, Admin Layout & Accounting P&L (`/pos/reports`, `FinancialAccountingTab.tsx`, `AdminWorkspace.tsx`, `StockAuditTabs.tsx`, `CustomersTab.tsx`)**:
  - Standar tanggal WIB (`Asia/Jakarta` via `jakartaDate()`), KPI `StatCard` memakai `JetBrains Mono tabular-nums` tanpa `uppercase tracking-wider`, dilengkapi **Payment Mix Stacked Bar**, **Margin Progress Bar**, toggle tema, `@media print`, serta tab `role="tablist"` dengan indikator `border-block-end` (WCAG 1.4.1) dan scroll-edge fade mask (`.fahinex-tab-scroller`).
  - **Rincian Laba Rugi Single-Rail (Xero pattern)**: 100% ritel (tanpa modul Agen/PPOB), seluruh label kiri & nominal kanan sejajar `Δ = 0.00px`, subtotal `Laba kotor ritel` memakai band `-mx-2.5 px-2.5`, total berbatas ganda `border-t-2 border-outline`, dan memo non-aditif `Setoran konsinyasi` dipisahkan rapi di bawah total.
  - **Admin Collapsible Sidebar (Shopify/shadcn/Square pattern)**: 3 domain (`Katalog & Stok`, `Pelanggan & Supplier`, `Keuangan & Tim`) dengan **`Pengaturan Toko`** selalu dipin di footer terbawah (`lg:mt-auto lg:pt-2 lg:border-t lg:border-outline-variant`). Di desktop (`>= 1024px`), sidebar dapat diciutkan menjadi **icon-rail `56px`** (`lg:w-14`) melalui tombol inline `PanelLeftClose`/`PanelLeftOpen`, edge rail kanan (`.fahinex-sidebar-rail`), atau shortcut **`Ctrl+B` / `Cmd+B`** (persisten di `localStorage`), dengan judul grup berubah mulus menjadi pemisah hairline `24×1px`, transisi lebar `180ms` khusus `prefers-reduced-motion: no-preference`, serta tooltip top-layer `popover="manual"` bebas clipping `overflow-y` (WCAG 1.4.13). Di mobile (`< 1024px`) tetap memakai strip tab horizontal.
  - **Stock Adjustment 2-Column Workspace (`7:5` grid)**: Form penyesuaian & quick chips di kiri (`xl:col-span-7`) + kartu Pratinjau Dampak Stok real-time & feed Penyesuaian Terakhir di kanan (`xl:col-span-5`), menghilangkan ruang kosong berlebih.
  - **Formatted Currency Stepper (`format-currency-input.ts`)**: Input nominal Rupiah (Batas Limit Kredit, Nominal Diskon, Bayar Hutang) memakai `<input type="text" inputMode="numeric">` bertitik ribuan `id-ID`, tombol `−` / `+` & panah keyboard kelipatan `Rp 50.000` (`Shift` = `Rp 100.000`), serta preset nominal cepat (nol `<input type="number">` `±1`).
- **Navigation, Touch Ergonomics, Multi-Form-Factor & Adaptive Environment**:
  - **Exact Shell Partition**: Compact Shell aktif pada `(max-width: 767px)` **atau** `(max-height: 500px) and (pointer: coarse)` (mencakup HP portrait `360×640` & HP landscape `667×375`–`844×390`, menyembunyikan footer shortcut desktop & membuka `PaymentPanel` via drawer `Bayar Sekarang`); Split Shell aktif pada tablet portrait `>= 768px` & desktop dengan batas ergonomis ultrawide `max-w-[1440px]` di Admin serta clamp `PaymentPanel` (`clamp(17.5rem, 29vw, 24rem); max-inline-size: min(38vw, 440px)`).
  - **Named Container Queries**: `#cart-table-section` (`container: cart-pane / inline-size`) otomatis beralih antara Touch Card View (`<34rem`) dan proportional 6-column table (`>=34rem`), `#quick-pick-panel` memakai intrinsic grid `repeat(auto-fill, minmax(min(100%, 10.5rem), 1fr))`, dan `#admin-main-content-area` (`container: admin-pane / inline-size`).
  - **OS Text Scale, Preferences, Display & Print**: `<meta name="text-scale" content="scale">` + 100% tipografi `rem` (`0` kelas `text-[*px]`) lolos zoom `200%` WCAG 1.4.4; 4-sisi `env(safe-area-inset-*)` + `interactive-widget=resizes-content` + `--keyboard-inset-height`; `min-block-size`/`min-inline-size: var(--target-size)` (`44px` di `pointer: coarse`); `forced-colors: active` (`ButtonBorder`, `Highlight`/`HighlightText`), `prefers-contrast: more|less`, `prefers-reduced-transparency`, `prefers-reduced-motion` + `update: slow`, `color-gamut: p3`, `inverted-colors`, `horizontal-viewport-segments: 2`, `<noscript>`, serta `@media print` ink-safe (`@page { margin: 12mm }`, reset penuh token `.dark` ke kertas putih `#ffffff` + `#0f172a`).
  - **Runtime Environment (`lib/device/environment.ts`, `hooks/useDeviceEnvironment.ts`)**: Deteksi SSR-safe untuk `onLine`/`connection.effectiveType`/`saveData`, `getBattery()`, `hardwareConcurrency`/`deviceMemory`, `document.visibilityState` (menjeda interval jam saat tab tersembunyi), `VirtualKeyboard`/`visualViewport`, `timeZone`/`locale`, serta 3-state tema (`Gelap` default Obsidian / `Terang` / `Ikuti Sistem`).
  - **Header & IME Safety**: Header kasir ringkas wrap-safe (`<=6` kontrol owner / `<=4` kasir), opsi lanjutan (Diskon, Lebih Bayar QRIS) terlipat di `<details>`, seluruh handler `Enter` kustom dilindungi guard IME (`isComposing || keyCode === 229`), semua tabel memakai `.responsive-table-region`, dan baris daftar panjang memakai `.fahinex-deferred-row` (`content-visibility: auto`).
- **Form Focus System (`globals.css`, `.fahinex-input-group`, `.mobile-search`)**: Seluruh `<input>` teks/angka/tanggal, `<textarea>`, dan `<select>` menggunakan **tepat 1 garis fokus solid `2px` rata tepi** (`outline: 2px solid var(--focus-ring); outline-offset: -2px; border-color: var(--focus-ring); box-shadow: none`) — nol garis ganda, nol clipping di dalam `overflow: hidden`, error terfokus tetap 1 garis merah (`--error`), wrapper komposit menerapkan ring tunggal pada container induk (`:focus-within`), sedangkan tombol/link/checkbox tetap memakai `outline-offset: 2px` khusus navigasi keyboard (`:focus-visible`).
- **Figma Specification (`/figma-use`)**: Blueprint variabel Light/Dark dengan explicit `scopes`, Text Styles, dan inventaris `COMPONENT_SET` tersedia di [docs/design/figma-design-system-spec.md](docs/design/figma-design-system-spec.md).
- **Login Screen (`/login`, Asymmetric `60% / 40%` CSS Grid Split + Editorial Vector)**:
  - **Komposisi Form Dominan (`60%` desktop via `.login-split-shell` `grid-template-columns: minmax(0, 60fr) minmax(0, 40fr)`)**: Kiri mengambil tepat `60%` lebar layar dengan form tanpa kotak card (`.login-form-inner` `max-inline-size: 460px`, heading fluid `.login-heading-fluid` `clamp(1.75rem, 1.35rem + 1vw, 2.25rem)`, input & tombol utama Core Teal `#008080` `48px` / `h-12`) pada latar bersih (`#070709` dark / `#FFFFFF` light), logo Fahinex di kiri atas + toggle tema ikon-saja di kanan atas. Seluruh aturan split & skala ditempatkan sebagai CSS semantik di `globals.css` (tahan terhadap cache dev HMR).
  - **Panel Ilustrasi Vector Kanan (`≥1024px`, `40%`, `100dvh`)**: Komponen tunggal *single-source* [LoginAvatarIllustration.tsx](app/components/auth/LoginAvatarIllustration.tsx) (`viewBox="36 60 952 840"`, `shapeRendering="geometricPrecision"`, berlatar transparan, `max-inline-size: 440px`, `max-block-size: 72dvh`, `aspect-ratio: 952 / 840` agar form login selalu lebih besar dan dominan di seluruh ukuran layar) menampilkan pose orisinal **Kasir / Pemilik UMKM Fahinex**. Seluruh lapisan tubuh karakter dibungkus **Unified Character `<clipPath>`** (`PATH_CHARACTER_SILHOUETTE`, dengan *deep internal overlap* kulit `+16px` dan *outer edge dominance* `+5px` pada rambut/baju sehingga `0.00px` celah sambungan maupun putih berlebih). Warna vektor dikendalikan CSS custom properties `light-dark()` (fallback `:where(.dark)` + `@media (forced-colors: active)`) di atas latar `.login-avatar-pane` (`light-dark(#D2E9E9, #0A1214)`) dan `border-inline-start: 1px solid` konstan (`Δx = 0.00px, Δy = 0.00px`). Spesifikasi Figma padanan (`/figma-use`): split Auto-Layout `60% / 40%`, grup semantik (`#login-art-doodles`, `#login-art-counter-pos`, `#login-art-character` sebagai Figma Mask Group `isMask = true`, `#login-art-counter`, `#login-art-success-badge`) via `figma.createNodeFromSvg()` menjadi `COMPONENT_SET` (`Theme=Light | Dark`) terikat Figma Color Variables `login/art/*`. Kolom form `<main>` memakai `.login-form-column` (`block-size: 100dvh; overflow-y: auto; overscroll-behavior: contain`) dan `justify-content: safe center` agar tombol `Masuk` selalu dapat digulir penuh pada viewport pendek/mobile.
  - **Standar Modern Web**: Autofill penuh (`autocomplete="username"` / `"current-password"`, `:is(:autofill, :-webkit-autofill)`), checkbox kustom aksesibel (`.login-checkbox` `appearance: none` + CSS mask + hit-target `44px` + `forced-colors`), validasi pasca-interaksi (`:user-invalid` + `aria-invalid`/`aria-describedby` + live region sopan), deteksi `CAPS LOCK`, dialog bantuan native `<dialog>`, dan `<progress class="login-spinner">` semantik.
- **Iconography**: Ikon garis konsisten dari `lucide-react` saja (tanpa emoji mentah).
