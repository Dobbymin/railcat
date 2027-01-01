#!/usr/bin/env bash
# Production deploy. Runs on the server (self-hosted runner) from the repo checkout.
#   deploy.sh            build, start, check. Failure: go back to :previous, unless its data may not fit any more.
#   deploy.sh rollback   go back to :previous without that question. A person decided it.
# :previous is the last release that passed the checks.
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
migrations=apps/backend/prisma/migrations #@nest
migrations=apps/backend/migrations #@axum
# becomes a label of the backend image
MIGRATIONS=$(ls -1 "$migrations" 2>/dev/null | grep -vx migration_lock.toml | paste -sd, - || true)
export MIGRATIONS
export APP_ENV_FILE NODE_VERSION BUN_VERSION HTTP_PORT #@fe
export APP_ENV_FILE HTTP_PORT #@nofe

project=PROJECT
images="$project-frontend $project-backend" #@fe
images="$project-backend" #@nofe
compose() { docker compose -f docker-compose.prod.yml "$@"; }
has_image() { docker image inspect "$1" >/dev/null 2>&1; }

# deploy/smoke.sh (optional, written by the project) gets the address and only reads
serving() {
  curl -fsS --max-time 5 "http://localhost:$HTTP_PORT/" >/dev/null 2>&1 || return 1 #@fe
  curl -fsS --max-time 5 "http://localhost:$HTTP_PORT/api/health" 2>/dev/null | grep -q '"status":"UP"' || return 1
  [ ! -f deploy/smoke.sh ] || smoke=$(bash deploy/smoke.sh "http://localhost:$HTTP_PORT" 2>&1)
}

healthy() {
  smoke=
  for _ in $(seq 1 "${HEALTH_TRIES:-45}"); do
    if serving; then return 0; fi
    sleep 2
  done
  [ -z "$smoke" ] || echo "deploy/smoke.sh: $smoke" >&2
  return 1
}

# the image id that the service of $1 runs
running_image() {
  local id
  id=$(compose ps -q "${1#"$project"-}" 2>/dev/null | head -n 1)
  [ -z "$id" ] || docker inspect --format '{{.Image}}' "$id"
}

without_previous() {
  for img in $images; do has_image "$img:previous" || echo "$img"; done
}

# Migrations that :previous does not know and deploy/rollback-safe does not list.
unclear_migrations() {
  local known name
  known=$(docker image inspect --format '{{index .Config.Labels "railcat.migrations"}}' "$project-backend:previous")
  if [ -z "$MIGRATIONS" ]; then
    [ -z "$known" ] || echo "nothing found in $migrations"
    return 0
  fi
  for name in ${MIGRATIONS//,/ }; do
    case ",$known," in *",$name,"*) continue ;; esac
    awk -v name="$name" '$1 == name { found = 1 } END { exit !found }' deploy/rollback-safe 2>/dev/null || echo "$name"
  done
}

roll_back() {
  missing=$(without_previous)
  if [ -n "$missing" ]; then
    echo "rollback: no previous images:" $missing >&2
    return 1
  fi
  for img in $images; do docker tag "$img:previous" "$img:latest"; done
  if compose up -d --no-build && healthy; then
    for img in $images; do
      if [ "$(running_image "$img")" != "$(docker image inspect --format '{{.Id}}' "$img:previous")" ]; then
        echo "rollback: $img does not run the previous image" >&2
        return 1
      fi
    done
    echo "rollback: previous version is healthy" >&2
    return 0
  fi
  echo "rollback: still unhealthy" >&2
  return 1
}

case ${1:-deploy} in
  deploy) ;;
  rollback) if roll_back; then exit 0; else exit 1; fi ;;
  *) echo "usage: deploy.sh [deploy|rollback]" >&2; exit 64 ;;
esac

# 1. Only step 3 moves :previous, so an interrupted deploy cannot make an unchecked image the way back.
# A server without it (first deploy, or an older deploy.sh) gets it from what runs, when that works now.
missing=$(without_previous)
if [ -n "$missing" ] && serving; then
  for img in $missing; do
    id=$(running_image "$img")
    [ -z "$id" ] || docker tag "$id" "$img:previous"
  done
fi

# 2. build and start (a failed build leaves the running containers untouched)
if ! compose build; then
  if [ -z "$(compose ps -q)" ]; then echo "deploy: build failed, nothing is running" >&2
  elif healthy; then echo "deploy: build failed, running version is healthy" >&2
  else echo "deploy: build failed, running version is unhealthy" >&2; fi
  exit 1
fi

# 3. verify (a failed `up`, e.g. a taken port, rolls back like a failed health check)
if compose up -d --remove-orphans && healthy; then
  for img in $images; do docker tag "$img:latest" "$img:previous"; done
  docker container prune -f --filter "label=com.docker.compose.project=$project"
  docker image prune -f --filter "label=railcat.project=$project"   # old untagged builds; build cache kept
  echo "deploy: healthy on port $HTTP_PORT"
  exit 0
fi

# 4. go back
echo "deploy: health check failed" >&2
compose logs --tail=60 backend frontend nginx >&2 || true #@fe
compose logs --tail=60 backend nginx >&2 || true #@nofe
if [ -z "$(without_previous)" ]; then
  unclear=$(unclear_migrations)
  if [ -n "$unclear" ]; then
    echo "rollback: stopped, the previous version may not work with the data after:" $unclear >&2
    exit 1
  fi
fi
roll_back || true
exit 1
