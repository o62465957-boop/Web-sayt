#!/usr/bin/env sh
# Daily automated encrypted PostgreSQL backup for PEAK FACTORY OS
# Schedule via cron: 0 2 * * * /path/to/scripts/backup.sh
# Restore: openssl enc -d -aes-256-cbc -pbkdf2 -pass env:BACKUP_PASSPHRASE -in peak-backup.sql.gz.enc | gunzip | psql ...

set -eu

BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
CONTAINER_NAME="${PG_CONTAINER:-postgres}"
PG_USER="${SQL_USER:-peak}"
PG_DB="${SQL_DB_NAME:-peak_factory}"
PASSPHRASE="${BACKUP_PASSPHRASE:-${FIELD_ENCRYPTION_KEY:-}}"

if [ -z "$PASSPHRASE" ]; then
  echo "ERROR: Set BACKUP_PASSPHRASE or FIELD_ENCRYPTION_KEY before running backup." >&2
  exit 1
fi

mkdir -p "$BACKUP_DIR"
STAMP="$(date -u +%Y%m%d_%H%M%S)"
OUT_FILE="$BACKUP_DIR/peak_${PG_DB}_${STAMP}.sql.gz.enc"

if command -v docker >/dev/null 2>&1 && docker compose ps -q "$CONTAINER_NAME" >/dev/null 2>&1; then
  docker compose exec -T "$CONTAINER_NAME" pg_dump -U "$PG_USER" -d "$PG_DB" --no-owner --no-acl \
    | gzip -9 \
    | openssl enc -aes-256-cbc -salt -pbkdf2 -iter 100000 -pass env:PASSPHRASE -out "$OUT_FILE"
else
  PGPASSWORD="${SQL_PASSWORD:-}" pg_dump -h "${SQL_HOST:-127.0.0.1}" -U "$PG_USER" -d "$PG_DB" --no-owner --no-acl \
    | gzip -9 \
    | openssl enc -aes-256-cbc -salt -pbkdf2 -iter 100000 -pass env:PASSPHRASE -out "$OUT_FILE"
fi

chmod 600 "$OUT_FILE"
find "$BACKUP_DIR" -name "peak_*.sql.gz.enc" -mtime "+$RETENTION_DAYS" -delete
echo "Encrypted backup created: $OUT_FILE"
