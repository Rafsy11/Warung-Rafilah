#!/usr/bin/env bash
set -Eeuo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
source "$ROOT/scripts/docker-context.sh"

BACKUP_DIR="${BACKUP_DIR:-$ROOT/backups}"
DUMP_FILE="${1:-}"

if [[ -z "$DUMP_FILE" ]]; then
  DUMP_FILE="$(find "$BACKUP_DIR" -maxdepth 1 -type f -name 'pos_backup_*.dump' -print | sort -r | head -n 1 || true)"
fi

if [[ -z "$DUMP_FILE" || ! -s "$DUMP_FILE" ]]; then
  echo "File backup tidak ditemukan atau kosong: ${DUMP_FILE:-<kosong>}" >&2
  exit 1
fi

SHA_FILE="${DUMP_FILE}.sha256"
if [[ -f "$SHA_FILE" ]]; then
  sha256sum -c "$SHA_FILE"
fi

DRILL_DB="pos_restore_drill_$(date +%s)_$$"
cleanup() {
  docker exec pos_postgres sh -c 'dropdb --if-exists -U "$POSTGRES_USER" "$1"' sh "$DRILL_DB" >/dev/null 2>&1 || true
}
trap cleanup EXIT

docker exec pos_postgres sh -c 'createdb -U "$POSTGRES_USER" "$1"' sh "$DRILL_DB"
docker exec -i pos_postgres sh -c 'pg_restore --exit-on-error --no-owner --no-privileges -U "$POSTGRES_USER" -d "$1"' sh "$DRILL_DB" < "$DUMP_FILE"

COUNTS="$(docker exec -i pos_postgres sh -c 'psql -U "$POSTGRES_USER" -d "$1" -At -v ON_ERROR_STOP=1' sh "$DRILL_DB" <<'SQL'
SELECT 'tenants=' || (SELECT count(*) FROM core.tenants)
    || ',products=' || (SELECT count(*) FROM warung.products)
    || ',sales=' || (SELECT count(*) FROM warung.sales);
SQL
)"

echo "Restore drill OK ($DUMP_FILE): $COUNTS"
