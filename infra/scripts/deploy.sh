#!/usr/bin/env bash
# Deploys a new version with no downtime (D-34):
#   1. git pull (fast-forward only) on the branch the server tracks
#   2. build the images, tagged with the commit
#   3. back up, then run the migrate job (migrations must keep working with the version still running)
#   4. restart api1, wait until healthy; then api2, wait until healthy. Caddy sends traffic to the healthy one.
#   5. rebuild/reload Caddy (Caddyfile). The product website deploys on its own server: infra/site/deploy.sh
#
#   infra/scripts/deploy.sh                 pull and deploy
#   infra/scripts/deploy.sh --no-pull       deploy what is checked out (e.g. after `git checkout <tag>`)
#   infra/scripts/deploy.sh --no-backup     skip the pre-deploy backup (not recommended)
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

pull=1 backup=1
for a in "$@"; do
  case "$a" in
    --no-pull) pull=0 ;;
    --no-backup) backup=0 ;;
    *) die "unknown option $a" ;;
  esac
done

cd "$ROOT"
[ -r "$ENV_FILE" ] || die "no $ENV_FILE (copy .env.example and fill it in)"
if [ "$pull" = 1 ]; then
  [ -z "$(git status --porcelain --untracked-files=no)" ] || die "the server checkout has local changes; fix them first (git status)"
  git pull --ff-only
fi
PAHUNA_TAG="$(git rev-parse --short HEAD)"; export PAHUNA_TAG
log "deploying $PAHUNA_TAG"

"${COMPOSE[@]}" build migrate api1 api2 caddy
# Also tag as latest, so a plain `docker compose up -d` later (or the demo stack) uses this same build.
docker tag "pahuna-api:$PAHUNA_TAG" pahuna-api:latest
docker tag "pahuna-caddy:$PAHUNA_TAG" pahuna-caddy:latest

if [ "$backup" = 1 ] && [ -n "$("${COMPOSE[@]}" ps -q db)" ]; then
  "$ROOT/infra/scripts/backup.sh"
fi

"${COMPOSE[@]}" up -d db
"${COMPOSE[@]}" run --rm migrate

# One at a time: while api1 restarts, api2 serves everyone (and the other way round).
for svc in api1 api2; do
  log "restarting $svc"
  "${COMPOSE[@]}" up -d --no-deps --force-recreate "$svc"
  wait_healthy "$svc" 180
  sleep 5   # let Caddy's health check (every 5 s) see it before the other one goes down
done

"${COMPOSE[@]}" up -d --no-deps caddy
"${COMPOSE[@]}" exec -T caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile

# The demo hotel (infra/demo) runs the same image: move it to this build too, if it is set up on this server.
if [ -r "$ROOT/infra/demo/.env" ] && [ -n "$(docker ps -q --filter label=com.docker.compose.project=pahuna-demo)" ]; then
  log "updating the demo hotel"
  PAHUNA_TAG=latest docker compose -p pahuna-demo --env-file "$ROOT/infra/demo/.env" -f "$ROOT/infra/demo/docker-compose.yml" up -d
fi
log "deployed $PAHUNA_TAG"
docker image prune -f --filter "until=168h" >/dev/null || true
