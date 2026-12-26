#!/usr/bin/env bash
set -Eeuo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MODE="${1:---print}"
CRON_LINE="30 2 * * * cd \"$ROOT\" && /usr/bin/env bash \"$ROOT/scripts/backup-db-scheduled.sh\" >> \"$ROOT/backups/backup.log\" 2>&1"

case "$MODE" in
  --print)
    echo "# Crontab harian (02:30):"
    echo "$CRON_LINE"
    echo ""
    echo "# Atau systemd timer:"
    echo "sudo cp \"$ROOT/infra/systemd/fahinex-db-backup.\"{service,timer} /etc/systemd/system/"
    echo "sudo systemctl daemon-reload && sudo systemctl enable --now fahinex-db-backup.timer"
    ;;
  --cron)
    mkdir -p "$ROOT/backups"
    EXISTING="$(crontab -l 2>/dev/null || true)"
    if grep -Fq "backup-db-scheduled.sh" <<< "$EXISTING"; then
      echo "Jadwal backup sudah terpasang di crontab."
      exit 0
    fi
    { printf '%s\n' "$EXISTING"; printf '%s\n' "$CRON_LINE"; } | sed '/^$/d' | crontab -
    echo "Jadwal backup harian 02:30 berhasil dipasang di crontab."
    ;;
  --systemd)
    if [[ "$ROOT" == *'|'* || "$ROOT" == *'&'* || "$ROOT" == *'\'* || "$ROOT" == *$'\n'* ]]; then
      echo "Path repositori mengandung karakter tidak aman untuk substitusi systemd: $ROOT" >&2
      exit 1
    fi
    if ! id -u fahinex-backup >/dev/null 2>&1; then
      echo "Peringatan: user sistem 'fahinex-backup' belum ada. Buat dulu dengan:" >&2
      echo "  sudo useradd --system --no-create-home --shell /usr/sbin/nologin fahinex-backup" >&2
      echo "Lalu pastikan 'fahinex-backup' dapat menulis ke $ROOT/backups dan membaca .env/docker." >&2
    fi
    sed "s|/opt/fahinex-pos|$ROOT|g" "$ROOT/infra/systemd/fahinex-db-backup.service" > /etc/systemd/system/fahinex-db-backup.service
    cp "$ROOT/infra/systemd/fahinex-db-backup.timer" /etc/systemd/system/fahinex-db-backup.timer
    systemctl daemon-reload
    systemctl enable --now fahinex-db-backup.timer
    echo "Systemd timer fahinex-db-backup.timer aktif."
    ;;
  *)
    echo "Penggunaan: bash scripts/install-backup-cron.sh [--print|--cron|--systemd]" >&2
    exit 1
    ;;
esac
