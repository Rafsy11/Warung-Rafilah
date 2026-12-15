---
name: Fahinex POS Design System
description: Dominant Obsidian Black dark-first design system with Light Mode support and Fahinex Teal accents for UMKM SaaS & AaaS POS operations.
colors:
  primary: "#008080"
  signal-teal: "#14B8A6"
  deep-anchor: "#044A4D"
  neutral-bg: "#070709"
  surface: "#101114"
  surface-low: "#15171C"
  surface-high: "#1D2027"
  outline: "#262932"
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

# Design System: Fahinex POS (Brand Identity v1.0)

## 1. Overview

**Creative North Star: "Obsidian Counter Clarity — Fahinex v1.0"**

Fahinex POS menggunakan pendekatan **Dominant Obsidian Black** (dark-first dengan toggle Light Mode `#F4F8F8` + `#FFFFFF`) dipadukan aksen tegas **Fahinex Core Teal (`#008080`)** dan **Signal Teal (`#14B8A6`)**. Tujuannya adalah kejelasan kasir berkecepatan tinggi untuk berbagai jenis UMKM tanpa kebisingan visual, tanpa gradasi mencolok, tanpa bayangan gelap berlebihan, dan tanpa emoji mentah.

## 2. Colors

### Brand & Accents
- **Core Teal (`#008080`)**: Aksi primer, CTA pembayaran, indikator aktif, dan fokus input.
- **Signal Teal (`#14B8A6`)**: Border fokus (`:focus-visible`), aksen aktif di permukaan gelap, dan status informasi.
- **Deep Anchor (`#044A4D`)**: Permukaan aksen primer terkendali dan container kontras.

### Dominant Obsidian Black Surfaces (Default Dark Mode)
- **Canvas (`#070709`)**: Latar dasar aplikasi.
- **Surface Lowest / Card (`#101114`)**: Kartu utama, modal `<dialog>`, panel pembayaran, sidebar admin.
- **Surface Low (`#15171C`)**: Header bar, kolom sekunder, grup input.
- **Surface High (`#1D2027`)**: Hover state dan elemen terangkat.
- **Outline Variant (`#262932`)**: Garis batas halus 1px untuk pemisahan tonal tanpa shadow berat.

### Light Mode Surfaces (Opt-in Toggle)
- **Canvas (`#F4F8F8`)**, **Card (`#FFFFFF`)**, **Surface Low (`#EEF4F4`)**, **Outline (`#D4E2E2`)**, **On-Surface (`#0F172A`)**.

## 3. Typography

- **Brand & Headings**: `Plus Jakarta Sans` (`600`/`700`, tracking `-0.02em`).
- **UI Body & Controls**: `Inter` (`400`–`700`).
- **Numbers, Currency & Barcodes**: `JetBrains Mono` (`tabular-nums slashed-zero`) untuk semua nominal Rp, kembalian, stok, dan barcode.

## 4. Components & Modern Web Standards

- **Logo (`FahinexLogo.tsx`)**: *The Sculpted F* flat solid vector (`viewBox="0 0 100 100"`), zero shadows/glows/gradients, tersedia varian `horizontal`, `mark`, dan `print-safe`.
- **Modals (`ModalDialog.tsx` & `ConfirmDialog.tsx`)**: Native `<dialog>` top-layer melalui `showModal()`, `closedby="any"` / `"none"`, `@starting-style` + `allow-discrete`, serta `overscroll-behavior: contain` (zero `window.alert` / `window.confirm`).
- **Toast Notifications (`ToastProvider.tsx`)**: Container `popover="manual"` top-layer dengan `ariaNotify()` + fallback `.sr-only` live region, pause saat hover/focus, dan antrean supresi ketika modal terbuka.
- **Navigation & Density**: Header kasir ringkas (`<=6` kontrol owner / `<=4` kasir), opsi lanjutan (Diskon, Lebih Bayar QRIS) terlipat di `<details>`, dan semua tabel memakai `.responsive-table-region`.
- **Login Screen (`/login`, Clean 50/50 Split + Editorial Avatar)**:
  - **Komposisi 50/50 Minimalis**: Kiri 50% form tanpa kotak card (`max-w-[360px]`) pada latar bersih (`#070709` dark / `#FFFFFF` light) dengan logo Fahinex di kiri atas + toggle tema ikon-saja di kanan atas; berisi hanya heading, nama toko SSR, input `Username`, `Password / PIN`, baris `Ingat selama 30 hari` + `Lupa PIN?`, dan tombol penuh Core Teal `#008080` `Masuk`. Nol bilah telemetri, nol jam, nol kartu fitur, nol elemen berlebih.
  - **Panel Avatar Kanan (`≥1024px`, Full-Bleed `50% × 100dvh`)**: Panel full-bleed tanpa padding (`container: avatar-pane / size`, `overflow: clip`) dengan latar adaptif `light-dark(#E2F2F2, #0A1214)` dan border konstan `1px` (`border-inline-start`, zero CLS) yang menumpuk aset `1024×1024` pixel-locked `/images/login-avatar.jpg` (Dark, `fetchPriority="high"`, harmonisasi latar `#0A1214` + perimeter 48px feathered tanpa batas kotak) dan `/images/login-avatar-light.png` (Light, `fetchPriority="low"`, `decoding="async"`, material-aware unmixed AA tanpa garis kasar/speck/takik bezel) di dalam grid eksplisit `grid-cols-1 grid-rows-1 w-full h-full` (`object-fit: cover; object-position: 50% 64%`, pengaman `@container avatar-pane (aspect-ratio < 3/4) or (aspect-ratio > 5/4)` beralih ke `object-fit: contain; object-position: center`, transisi `opacity` khusus compositor). Spesifikasi Figma padanan: `paddingTop/Right/Bottom/Left = 0`, `clipsContent = true`, `fills` `scaleMode: 'FILL'`, `layoutSizingHorizontal/Vertical = 'FILL'`. Kolom form `<main>` memakai `h-dvh overflow-y-auto overscroll-contain` agar tombol `Masuk` selalu dapat digulir penuh pada viewport pendek/mobile.
  - **Standar Modern Web**: Autofill penuh (`autocomplete="username"` / `"current-password"`, `:is(:autofill, :-webkit-autofill)`), checkbox kustom aksesibel (`.login-checkbox` `appearance: none` + CSS mask + hit-target `44px` + `forced-colors`), validasi pasca-interaksi (`:user-invalid` + `aria-invalid`/`aria-describedby` + live region sopan), deteksi `CAPS LOCK`, dialog bantuan native `<dialog>`, dan `<progress class="login-spinner">` semantik.
- **Iconography**: Ikon garis konsisten dari `lucide-react` saja (tanpa emoji mentah).
