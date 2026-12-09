set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
BACKUP_DIR="$ROOT_DIR/database/backups"
mkdir -p "$BACKUP_DIR"

if [ -f "$ROOT_DIR/.env" ]; then
  set -a
  . "$ROOT_DIR/.env"
  set +a
fi

if [ -z "${DATABASE_URL:-}" ]; then
  echo "DATABASE_URL is not set. Use node database/scripts/backup.mjs for Supabase REST snapshots or set DATABASE_URL for pg_dump." >&2
  exit 1
fi

if ! command -v pg_dump >/dev/null 2>&1; then
  echo "pg_dump is not installed on this machine." >&2
  exit 1
fi

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_FILE="$BACKUP_DIR/menuburger-pg-$STAMP.dump"
pg_dump --format=custom --no-owner --no-privileges --schema=public --file="$OUT_FILE" "$DATABASE_URL"
pg_restore --list "$OUT_FILE" >/dev/null
echo "Verified pg_dump archive: $OUT_FILE"
