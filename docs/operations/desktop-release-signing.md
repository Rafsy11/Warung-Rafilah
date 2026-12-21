# Desktop Release Signing, Notarization, Updater & Offline Installer

Panduan operasional untuk membangun, menandatangani, dan merilis paket desktop **Fahinex POS** (`com.fahinex.pos`) secara aman di CI (`.github/workflows/build-desktop.yml`) maupun di mesin Windows lokal.

---

## 1. Batas Kemampuan Lokal vs. Kredensial Eksternal

| Komponen | Tersedia Secara Lokal / CI Tanpa Secret | Memerlukan Kredensial Eksternal (GitHub Secrets / Vault) |
|---|---|---|
| **Windows Installer (`embedBootstrapper` & `offlineInstaller`)** | Build NSIS (`Fahinex POS_0.1.0_x64-setup.exe` dan `*-offline-setup.exe`), konfigurasi `digestAlgorithm: "sha256"`, `tsp: true` | Sertifikat **Authenticode OV/EV** (`.pfx`) + password untuk tanda tangan digital yang dipercaya Windows SmartScreen |
| **macOS Bundle (`.dmg`)** | Build universal target di runner `macos-latest` (`hardenedRuntime: true`, `minimumSystemVersion: "10.15"`) | Sertifikat **Apple Developer ID Application** (`.p12`) + **App Store Connect API Key** (`.p8`) atau Apple ID App-Specific Password untuk notarization |
| **Linux Bundle (`.deb`, `.AppImage`)** | Build penuh di runner `ubuntu-22.04` | OPSIONAL: Minisign keypair jika mengaktifkan auto-updater `.sig` |
| **Auto-Updater (`tauri.updater.conf.json`)** | Template konfigurasi updater, validasi HTTPS endpoint & resolusi env/config di runtime (`updater.rs`) | **Minisign private key** (`TAURI_SIGNING_PRIVATE_KEY`) + password untuk menandatangani `.sig` dan `latest.json` |

> **Aturan Keamanan Mutlak**: Dilarang keras menyimpan sertifikat `.pfx`/`.p12`, private key `.key`/`.p8`, password, atau thumbprint di dalam kode sumber, `tauri*.conf.json`, maupun workflow YAML. Seluruh kredensial hanya disuntikkan melalui **GitHub Secrets / Environment Variables**.

---

## 2. Daftar GitHub Secrets & Variables

Konfigurasi berikut bersifat kondisional: jika secret belum diisi, workflow tetap berjalan membangun artefak standar tanpa signing/updater.

### A. Windows Authenticode Signing

| Nama | Jenis | Wajib | Keterangan |
|---|---|---|---|
| `WINDOWS_CERTIFICATE` | Secret | Ya (untuk signed Windows) | File sertifikat `.pfx` dalam format Base64 satu baris (`[Convert]::ToBase64String([IO.File]::ReadAllBytes("cert.pfx"))`) |
| `WINDOWS_CERTIFICATE_PASSWORD` | Secret | Ya (untuk signed Windows) | Password untuk membuka file `.pfx` |
| `WINDOWS_TIMESTAMP_URL` | Variable / Secret | Opsional | URL server RFC 3161 TSP timestamp (default: `http://timestamp.digicert.com`) |

Workflow mengimpor `.pfx` secara sementara ke `Cert:\CurrentUser\My` via `Import-PfxCertificate`, menghapus file `.pfx` sementara di blok `finally`, lalu menyuntikkan `bundle.windows.certificateThumbprint` dan `bundle.windows.timestampUrl` melalui environment variable `TAURI_CONFIG`.

### B. macOS Signing & Notarization

| Nama | Jenis | Wajib | Keterangan |
|---|---|---|---|
| `APPLE_CERTIFICATE` | Secret | Ya (untuk signed macOS) | Sertifikat Developer ID Application `.p12` dalam Base64 |
| `APPLE_CERTIFICATE_PASSWORD` | Secret | Ya (untuk signed macOS) | Password file `.p12` |
| `APPLE_SIGNING_IDENTITY` | Secret | Disarankan | Nama identitas signing, mis. `Developer ID Application: PT Fahinex (TEAMID)` |
| `APPLE_API_ISSUER` | Secret | Metode 1 (API Key) | Issuer ID dari App Store Connect API |
| `APPLE_API_KEY` | Secret | Metode 1 (API Key) | Key ID dari App Store Connect API |
| `APPLE_API_KEY_P8` | Secret | Metode 1 (API Key) | Isi file `.p8` (PEM mentah atau Base64); workflow menulisnya ke `$RUNNER_TEMP/AuthKey.p8` (`chmod 600`) dan mengisi `APPLE_API_KEY_PATH` |
| `APPLE_ID` | Secret | Metode 2 (Apple ID) | Email Apple Developer (hanya jika tidak memakai API Key) |
| `APPLE_PASSWORD` | Secret | Metode 2 (Apple ID) | App-Specific Password dari `appleid.apple.com` |
| `APPLE_TEAM_ID` | Secret | Metode 2 (Apple ID) | 10-karakter Team ID |

### C. Auto-Updater Signing (`Minisign`)

| Nama | Jenis | Wajib | Keterangan |
|---|---|---|---|
| `TAURI_SIGNING_PRIVATE_KEY` | Secret | Ya (untuk `.sig` & `latest.json`) | Isi private key Minisign hasil `tauri signer generate` |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | Secret | Opsional | Passphrase private key (kosongkan jika key dibuat tanpa password) |
| `TAURI_SIGNING_PUBLIC_KEY` | Secret / Env | Ya (untuk verifikasi build-time) | Public key Minisign (non-rahasia); disematkan ke binary saat compile via `option_env!("TAURI_SIGNING_PUBLIC_KEY")` |
| `FAHINEX_UPDATER_ENDPOINTS` | Variable / Secret | Opsional | Daftar URL HTTPS endpoint manifest dipisah koma (mis. `https://releases.fahinex.com/latest.json`) |

---

## 3. Cara Membuat Keypair Minisign Secara Aman

Jalankan perintah berikut **di luar direktori repository** (atau di folder sementara) agar private key tidak pernah tersentuh oleh `git status`:

```powershell
# PowerShell 5.1 (buat di folder lokal terproteksi, JANGAN di dalam repo)
$keyDir = Join-Path $env:USERPROFILE ".fahinex-keys"
New-Item -ItemType Directory -Force -Path $keyDir | Out-Null
cd desktop; npx tauri signer generate -w (Join-Path $keyDir "fahinex-updater.key"); if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
```

1. Simpan isi file `fahinex-updater.key` ke GitHub Secret `TAURI_SIGNING_PRIVATE_KEY`.
2. Simpan isi file `fahinex-updater.key.pub` ke GitHub Secret `TAURI_SIGNING_PUBLIC_KEY` (dan dapat pula diisi pada pengaturan fleet `DesktopConfig.updater_pubkey`).
3. Simpan salinan cadangan private key dan password di password manager organisasi. **Jangan pernah meng-commit file `.key` ke Git.**

---

## 4. Mekanisme Override `tauri.updater.conf.json`

File `desktop/src-tauri/tauri.updater.conf.json` sengaja hanya mengaktifkan:

```json
{
  "$schema": "https://schema.tauri.app/config/2",
  "bundle": {
    "createUpdaterArtifacts": true
  }
}
```

Tidak ada public key palsu atau endpoint statis di dalam file tersebut. Saat runtime dan build-time, modul `updater.rs` menyelesaikan konfigurasi updater dengan urutan prioritas berikut:

1. **Runtime config (`DesktopConfig`)**: `updater_endpoints` dan `updater_pubkey` di `desktop-config.json` (dapat diatur per-toko / CLI).
2. **Build-time / Runtime ENV**:
   - `FAHINEX_UPDATER_ENDPOINTS` (URL HTTPS dipisah koma, dibaca via `option_env!` saat kompilasi atau `std::env::var` saat runtime).
   - `TAURI_SIGNING_PUBLIC_KEY` (build-time `option_env!`) atau `FAHINEX_UPDATER_PUBKEY` (runtime env).
3. **`TAURI_CONFIG` JSON override**: Dapat dipakai saat build CI untuk menyuntikkan field `bundle.*` atau `plugins.*` tambahan tanpa mengubah file konfigurasi di repository.

---

## 5. Installer Windows: `embedBootstrapper` vs. `offlineInstaller`

Fahinex POS menyediakan dua varian installer Windows NSIS:

1. **Standar (`tauri.conf.json` — default)**:
   - `bundle.windows.webviewInstallMode`: `{ "type": "embedBootstrapper", "silent": true }`
   - Ukuran kecil (~1.8 MB tambahan). Mengunduh runtime WebView2 secara senyap jika PC kasir belum memilikinya.
   - Menghasilkan `Fahinex POS_0.1.0_x64-setup.exe` (plus `.sig` & `.nsis.zip` bila updater aktif).

2. **Offline (`tauri.offline-win.conf.json`)**:
   - `bundle.windows.webviewInstallMode`: `{ "type": "offlineInstaller", "silent": true }`
   - Menyertakan installer WebView2 penuh (~127 MB tambahan) agar PC kasir tanpa akses internet (LAN lokal / air-gapped) tetap dapat menginstal aplikasi.
   - Karena Tauri secara bawaan sama-sama menulis ke `Fahinex POS_0.1.0_x64-setup.exe`, skrip `npm run build:win-offline` otomatis mengganti nama hasilnya menjadi `Fahinex POS_0.1.0_x64-offline-setup.exe`.

### Aturan Staging Lokal & CI Agar Tidak Saling Menimpa

- **Di CI (`.github/workflows/build-desktop.yml`)**: Build standar (`embedBootstrapper` + artefak updater) dijalankan terlebih dahulu lalu disalin ke `desktop/ci-artifacts/`. Setelah itu, `npm run build:win-offline` dijalankan dan file `*-offline-setup.exe` disalin ke `desktop/ci-artifacts/nsis/` sebelum diunggah.
- **Di Windows Lokal (PowerShell 5.1)**: Jalankan `build:win-offline` **lebih dulu** (yang langsung me-rename output menjadi `*-offline-setup.exe`), baru jalankan `npm run build` agar kedua file berada berdampingan di `desktop/src-tauri/target/release/bundle/nsis/`:

```powershell
# PowerShell 5.1 — gunakan ';' dan '$LASTEXITCODE' (jangan gunakan '&&' atau '||')
cd "d:\My Web\Warung-Rafilah\desktop"
npm run build:win-offline; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
npm run build; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
Get-ChildItem "src-tauri\target\release\bundle\nsis\*.exe" | Select-Object Name, Length
```

Jika Anda sudah menjalankan `npm run build` lebih dulu, salin atau pindahkan `Fahinex POS_0.1.0_x64-setup.exe` ke folder staging sebelum menjalankan `npm run build:win-offline`, karena bundler Tauri menimpa `*-setup.exe` sebelum langkah rename berjalan.
