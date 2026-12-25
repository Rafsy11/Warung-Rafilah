#!/usr/bin/env bash
set -Eeuo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BACKUP_DIR="${BACKUP_DIR:-$ROOT/backups}"
BACKUP_RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
BACKUP_MIN_KEEP="${BACKUP_MIN_KEEP:-3}"
BACKUP_LOCK_DIR="${BACKUP_LOCK_FILE:-$BACKUP_DIR/.backup.lock}"

mkdir -p "$BACKUP_DIR"

if ! mkdir "$BACKUP_LOCK_DIR" 2>/dev/null; then
  echo "Backup lain masih berjalan (lock: $BACKUP_LOCK_DIR)." >&2
  exit 1
fi
trap 'rmdir -- "$BACKUP_LOCK_DIR" 2>/dev/null || true' EXIT

# 1. Run verified pg_dump + pg_restore --list + SHA-256 + optional BACKUP_MIRROR_DIR copy
DUMP_FILE="$(bash "$ROOT/scripts/backup-db-verified.sh")"
SHA_FILE="${DUMP_FILE}.sha256"

# 2. Optional off-site upload (rclone or aws CLI)
if [[ -n "${BACKUP_S3_URI:-}" ]]; then
  if command -v rclone >/dev/null 2>&1; then
    rclone copy -- "$DUMP_FILE" "$BACKUP_S3_URI"
    [[ -f "$SHA_FILE" ]] && rclone copy -- "$SHA_FILE" "$BACKUP_S3_URI"
  elif command -v aws >/dev/null 2>&1; then
    TARGET_URI="${BACKUP_S3_URI%/}/"
    aws s3 cp "$DUMP_FILE" "${TARGET_URI}$(basename "$DUMP_FILE")"
    [[ -f "$SHA_FILE" ]] && aws s3 cp "$SHA_FILE" "${TARGET_URI}$(basename "$SHA_FILE")"
  else
    echo "BACKUP_S3_URI diset, tetapi neither 'rclone' nor 'aws' ditemukan." >&2
    exit 1
  fi
fi

# 3. Safe retention pruning: ALWAYS keep at least BACKUP_MIN_KEEP newest verified dumps
if [[ "$BACKUP_MIN_KEEP" =~ ^[0-9]+$ && "$BACKUP_RETENTION_DAYS" =~ ^[0-9]+$ ]]; then
  mapfile -t ALL_DUMPS < <(find "$BACKUP_DIR" -maxdepth 1 -type f -name 'pos_backup_*.dump' -print | sort -r)
  IDX=0
  for CANDIDATE in "${ALL_DUMPS[@]}"; do
    IDX=$((IDX + 1))
    if (( IDX <= BACKUP_MIN_KEEP )); then
      continue
    fi
    if [[ -n "$(find "$CANDIDATE" -maxdepth 0 -mtime +"$BACKUP_RETENTION_DAYS" -print 2>/dev/null)" ]]; then
      rm -f -- "$CANDIDATE" "${CANDIDATE}.sha256"
    fi
  done
fi

echo "$DUMP_FILE"
