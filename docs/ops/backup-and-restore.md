# Panduan Backup & Uji Restore Fahinex POS

## 1. Backup Otomatis PostgreSQL (Server Cloud)

Skrip `scripts/backup-db-scheduled.sh` membungkus `scripts/backup-db-verified.sh` dengan:
- Lockfile anti-tumpang-tindih (`.backup.lock`).
- Verifikasi `pg_restore --list` dan checksum `.sha256`.
- Upload off-site opsional via `BACKUP_S3_URI` (`rclone` atau `aws` CLI).
- Rotasi retensi aman: menghapus dump lebih tua dari `BACKUP_RETENTION_DAYS` (default `14` hari) sambil selalu mempertahankan minimal `BACKUP_MIN_KEEP` (default `3`) dump terbaru.

### Pemasangan Jadwal Harian (02:30)

```bash
# Lihat perintah tanpa memasang
bash scripts/install-backup-cron.sh --print

# Pasang via crontab
bash scripts/install-backup-cron.sh --cron

# Atau pasang via systemd timer (root/sudo)
sudo bash scripts/install-backup-cron.sh --systemd
```

## 2. Uji Restore Non-Destruktif (Drill)

Jalankan berkala minimal 1x/bulan untuk memastikan arsip backup benar-benar bisa dipulihkan:

```bash
bash scripts/restore-db-verify.sh
# atau tentukan file spesifik
bash scripts/restore-db-verify.sh backups/pos_backup_20261225_023000_1234.dump
```

Skrip memverifikasi SHA-256, me-restore ke database temporer `pos_restore_drill_*`, memeriksa jumlah baris `core.tenants`, `warung.products`, dan `warung.sales`, lalu menghapus database temporer secara otomatis.

## 3. Backup Lokal SQLite Desktop

Aplikasi desktop Tauri membuat backup rotasi otomatis (`VACUUM INTO` + `PRAGMA quick_check`) di `<app_data_dir>/backups/` saat startup apabila snapshot terakhir berumur ≥ 12 jam atau belum ada. Retensi menyimpan 5 snapshot terbaru (`fahinex-pos-YYYYMMDD-HHMMSS.db`).
