#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

ENV_FILE="${ATLAS_ORACLE_ENV_FILE:-.env.oracle}"
COMPOSE=(docker compose --env-file "$ENV_FILE" -f compose.oracle.yml)
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
BACKUP_DIR="${ATLAS_BACKUP_ROOT:-$ROOT_DIR/backups}/$STAMP"

if [[ ! -f "$ENV_FILE" ]]; then
  echo "Missing $ENV_FILE." >&2
  exit 1
fi

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

"${COMPOSE[@]}" exec -T atlas-postgres \
  pg_dump -U atlas -d atlas --format=custom > "$BACKUP_DIR/postgres.dump"

docker run --rm \
  -v atlas-oracle-minio-data:/source:ro \
  -v "$BACKUP_DIR:/backup" \
  alpine:3.22 \
  tar -C /source -czf /backup/minio-data.tar.gz .

docker run --rm \
  -v atlas-oracle-atlas2-data:/source:ro \
  -v "$BACKUP_DIR:/backup" \
  alpine:3.22 \
  tar -C /source -czf /backup/atlas2-data.tar.gz .

if command -v sha256sum >/dev/null 2>&1; then
  sha256sum "$BACKUP_DIR/postgres.dump" "$BACKUP_DIR/minio-data.tar.gz" "$BACKUP_DIR/atlas2-data.tar.gz" > "$BACKUP_DIR/SHA256SUMS"
else
  shasum -a 256 "$BACKUP_DIR/postgres.dump" "$BACKUP_DIR/minio-data.tar.gz" "$BACKUP_DIR/atlas2-data.tar.gz" > "$BACKUP_DIR/SHA256SUMS"
fi

echo "Backup created: $BACKUP_DIR"
