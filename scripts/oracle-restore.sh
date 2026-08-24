#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

ENV_FILE="${ATLAS_ORACLE_ENV_FILE:-.env.oracle}"
COMPOSE=(docker compose --env-file "$ENV_FILE" -f compose.oracle.yml)
BACKUP_DIR="${1:-}"

if [[ -z "$BACKUP_DIR" || ! -f "$BACKUP_DIR/postgres.dump" || ! -f "$BACKUP_DIR/minio-data.tar.gz" || ! -f "$BACKUP_DIR/atlas2-data.tar.gz" ]]; then
  echo "Usage: ATLAS_RESTORE_CONFIRM=restore npm run oracle:restore -- /absolute/path/to/backup" >&2
  exit 1
fi

if [[ "${ATLAS_RESTORE_CONFIRM:-}" != "restore" ]]; then
  echo "Restore replaces the current demo database and object assets." >&2
  echo "Set ATLAS_RESTORE_CONFIRM=restore to continue." >&2
  exit 1
fi

if command -v sha256sum >/dev/null 2>&1; then
  (cd "$BACKUP_DIR" && sha256sum -c SHA256SUMS)
else
  (cd "$BACKUP_DIR" && shasum -a 256 -c SHA256SUMS)
fi

"${COMPOSE[@]}" stop atlas-app atlas-ocr-scheduler atlas-minio
"${COMPOSE[@]}" up -d atlas-postgres

"${COMPOSE[@]}" exec -T atlas-postgres \
  pg_restore -U atlas -d atlas --clean --if-exists --no-owner < "$BACKUP_DIR/postgres.dump"

docker run --rm \
  -v atlas-oracle-minio-data:/target \
  -v "$BACKUP_DIR:/backup:ro" \
  alpine:3.22 \
  sh -ec 'find /target -mindepth 1 -maxdepth 1 -exec rm -rf {} +; tar -C /target -xzf /backup/minio-data.tar.gz'

docker run --rm \
  -v atlas-oracle-atlas2-data:/target \
  -v "$BACKUP_DIR:/backup:ro" \
  alpine:3.22 \
  sh -ec 'find /target -mindepth 1 -maxdepth 1 -exec rm -rf {} +; tar -C /target -xzf /backup/atlas2-data.tar.gz'

"${COMPOSE[@]}" up -d
echo "Restore complete. Run npm run oracle:up to verify readiness."
