#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

ENV_FILE="${ATLAS_ORACLE_ENV_FILE:-.env.oracle}"
COMPOSE=(docker compose --env-file "$ENV_FILE" -f compose.oracle.yml)
if [[ "${ATLAS_ENABLE_CADDY:-0}" == "1" ]]; then
  COMPOSE=(docker compose --profile caddy --env-file "$ENV_FILE" -f compose.oracle.yml)
fi

if [[ ! -f "$ENV_FILE" ]]; then
  echo "Missing $ENV_FILE. Copy .env.oracle.example and replace every placeholder." >&2
  exit 1
fi

if grep -Eq '(^|=)replace_with_|example\.com' "$ENV_FILE"; then
  echo "$ENV_FILE still contains placeholder values." >&2
  exit 1
fi

chmod 600 "$ENV_FILE"
"${COMPOSE[@]}" config --quiet
# Docker Hub no longer serves minio/minio and minio/mc. Refresh what can be
# pulled and fall back to the images already cached on the VM; `up` below still
# fails loudly if an image is missing entirely.
"${COMPOSE[@]}" pull --ignore-pull-failures atlas-postgres atlas-minio atlas-minio-init
for image in $("${COMPOSE[@]}" config --images atlas-postgres atlas-minio atlas-minio-init); do
  if ! docker image inspect "$image" >/dev/null 2>&1; then
    echo "Required image $image is neither cached nor pullable." >&2
    exit 1
  fi
done
if [[ "${ATLAS_ENABLE_CADDY:-0}" == "1" ]]; then
  "${COMPOSE[@]}" pull atlas-caddy
fi
"${COMPOSE[@]}" up -d --build

echo "Waiting for Atlas health check..."
for attempt in {1..60}; do
  if "${COMPOSE[@]}" exec -T atlas-app node -e \
    "fetch('http://127.0.0.1:3000/api/health').then(async r=>{const p=await r.json();if(!r.ok||!p.ok)process.exit(1)}).catch(()=>process.exit(1))" \
    >/dev/null 2>&1; then
    break
  fi

  if [[ "$attempt" -eq 60 ]]; then
    "${COMPOSE[@]}" ps
    "${COMPOSE[@]}" logs --tail=120 atlas-app atlas-postgres atlas-minio atlas-migrate
    echo "Atlas did not become healthy." >&2
    exit 1
  fi
  sleep 5
done

"${COMPOSE[@]}" exec -T atlas-app node -e \
  "fetch('http://127.0.0.1:3000/api/ready').then(async r=>{const p=await r.json();console.log(JSON.stringify(p,null,2));if(!r.ok)process.exit(1)}).catch(e=>{console.error(e);process.exit(1)})"

deployment_url="$(sed -n 's/^ATLAS_DEPLOYMENT_URL=//p' "$ENV_FILE" | tail -1)"
if [[ -n "$deployment_url" ]]; then
  echo "Deployment URL: $deployment_url"
fi

"${COMPOSE[@]}" ps
