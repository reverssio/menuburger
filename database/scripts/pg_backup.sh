#!/usr/bin/env bash
set -euo pipefail
umask 077

ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
BACKUP_DIR="${BACKUP_DIR:-$HOME/.local/share/menuburger-backups}"
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR" || true

if [ -f "$ROOT_DIR/.env" ]; then
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in
      ''|\#*) continue ;;
    esac
    key="${line%%=*}"
    val="${line#*=}"
    val="${val%\"}"
    val="${val#\"}"
    val="${val%\'}"
    val="${val#\'}"
    if [ -n "$key" ] && [ -z "${!key:-}" ]; then
      export "$key=$val"
    fi
  done < "$ROOT_DIR/.env"
fi

if [ -z "${DATABASE_URL:-}" ]; then
  echo "DATABASE_URL is not set. Use npm run backup for encrypted Supabase REST snapshots or set DATABASE_URL for pg_dump." >&2
  exit 1
fi

if ! command -v pg_dump >/dev/null 2>&1 || ! command -v pg_restore >/dev/null 2>&1; then
  echo "pg_dump and pg_restore must be installed on this machine." >&2
  exit 1
fi

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
TMP_DUMP="$(mktemp "${TMPDIR:-/tmp}/menuburger-pg-${STAMP}.XXXXXX.dump")"
trap 'rm -f "$TMP_DUMP"' EXIT

pg_dump --format=custom --no-owner --schema=public --schema=private --file="$TMP_DUMP" "$DATABASE_URL"
pg_restore --list "$TMP_DUMP" >/dev/null

OUT_FILE="$BACKUP_DIR/menuburger-pg-${STAMP}.mbk.enc"
node "$ROOT_DIR/database/scripts/backup-crypto.mjs" encrypt-file "$TMP_DUMP" "$OUT_FILE"
