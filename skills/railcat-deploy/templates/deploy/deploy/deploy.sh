#!/usr/bin/env bash
# Production deploy. Runs on the server (self-hosted runner) from the repo checkout.
# Success: prune this project's unused images. Failure: roll back to :previous.
# MUST NOT: docker volume prune / system prune --volumes / compose down -v (DB data lives in a volume).
set -euo pipefail
cd "$(dirname "$0")/.."

: "${APP_ENV_FILE:?Set APP_ENV_FILE (repo variable) to the server env file path}"
[ -f "$APP_ENV_FILE" ] || { echo "deploy: env file not found: $APP_ENV_FILE" >&2; exit 1; }
NODE_VERSION=$(cat .nvmrc) #@fe
BUN_VERSION=$(sed -n 's/.*"packageManager": *"bun@\([^"+]*\).*/\1/p' package.json) #@fe
RUST_VERSION=$(sed -n 's/^channel *= *"\([^"]*\)".*/\1/p' rust-toolchain.toml) #@axum
export RUST_VERSION #@axum
HTTP_PORT=${HTTP_PORT:-80}
export APP_ENV_FILE NODE_VERSION BUN_VERSION HTTP_PORT #@fe
export APP_ENV_FILE HTTP_PORT #@nofe

project=PROJECT
images="$project-frontend $project-backend" #@fe
images="$project-backend" #@nofe
compose() { docker compose -f docker-compose.prod.yml "$@"; }

healthy() {
  for _ in $(seq 1 "${HEALTH_TRIES:-45}"); do
    if curl -fsS "http://localhost:$HTTP_PORT/" >/dev/null 2>&1 && #@fe
       curl -fsS "http://localhost:$HTTP_PORT/api/health" 2>/dev/null | grep -q '"status":"UP"'; then #@fe
    if curl -fsS "http://localhost:$HTTP_PORT/api/health" 2>/dev/null | grep -q '"status":"UP"'; then #@nofe
      return 0
    fi
    sleep 2
  done
  return 1
}

# 1. keep the running version for rollback
for img in $images; do
  if docker image inspect "$img:latest" >/dev/null 2>&1; then docker tag "$img:latest" "$img:previous"; fi
done

restore_previous() {
  rolled=false
  for img in $images; do
    if docker image inspect "$img:previous" >/dev/null 2>&1; then docker tag "$img:previous" "$img:latest"; rolled=true
    elif docker image inspect "$img:latest" >/dev/null 2>&1; then
      # never deployed: left as :latest, the failed image would become :previous on the next run
      docker tag "$img:latest" "$img:failed"
      docker rmi "$img:latest"
    fi
  done
}

# 2. build and start (a failed build leaves the running containers untouched)
if ! compose build; then
  echo "deploy: build failed, running version unchanged" >&2
  restore_previous
  exit 1
fi

# 3. verify (a failed `up`, e.g. a taken port, rolls back like a failed health check)
if compose up -d --remove-orphans && healthy; then
  docker container prune -f --filter "label=com.docker.compose.project=$project"
  for img in $images; do docker rmi "$img:previous" "$img:failed" >/dev/null 2>&1 || true; done
  docker image prune -f --filter "label=railcat.project=$project"   # old untagged builds; build cache kept
  echo "deploy: healthy on port $HTTP_PORT"
  exit 0
fi

# 4. roll back
echo "deploy: health check failed, rolling back" >&2
compose logs --tail=60 backend frontend nginx >&2 || true #@fe
compose logs --tail=60 backend nginx >&2 || true #@nofe
restore_previous
if $rolled; then
  if compose up -d --no-build && healthy; then echo "rollback: previous version is healthy" >&2; else echo "rollback: still unhealthy" >&2; fi
else
  echo "rollback: no previous images (first deploy)" >&2
fi
exit 1
