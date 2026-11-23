#!/usr/bin/env bash
# Wipes the PUBLIC DEMO database and loads fresh demo data dated around today. Run nightly from cron:
#   30 3 * * *  /opt/pahuna/app/infra/demo/reset.sh >> /var/log/pahuna-demo-reset.log 2>&1      (server clock in IST)
#
# It only ever touches the demo: it refuses unless
#   - infra/demo/.env has PAHUNA_DEMO=1,
#   - the database container belongs to the Compose project "pahuna-demo" and carries the demo-db label,
#   - that container's network is the demo's own (not the production "pahuna_data").
# Takes about a minute; demo.cynatech.in shows "The demo is being reset" meanwhile.
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="$DIR/.env"
PROJECT=pahuna-demo
DC=(docker compose -p "$PROJECT" --env-file "$ENV_FILE" -f "$DIR/docker-compose.yml")
log() { printf '%s pahuna-demo %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }
die() { log "ERROR: $*" >&2; exit 1; }

# ---- guards ----------------------------------------------------------------------------------
[ -r "$ENV_FILE" ] || die "no $ENV_FILE"
grep -qE '^PAHUNA_DEMO=1([[:space:]]|$)' "$ENV_FILE" || die "PAHUNA_DEMO=1 missing in $ENV_FILE: refusing"
"${DC[@]}" up -d demo-db
db="$("${DC[@]}" ps -q demo-db)"
[ -n "$db" ] || die "demo-db is not running"
[ "$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' "$db")" = "$PROJECT" ] || die "database container is not in project $PROJECT: refusing"
[ "$(docker inspect -f '{{index .Config.Labels "in.cynatech.pahuna.role"}}' "$db")" = demo-db ] || die "database container is not labelled demo-db: refusing"
nets="$(docker inspect -f '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}' "$db")"
[[ " $nets " == *" pahuna_data "* ]] && die "this database is on the production network: refusing"
for i in $(seq 1 30); do docker exec "$db" pg_isready -U postgres -d postgres -q && break; sleep 2; done

# ---- wipe and reload -------------------------------------------------------------------------
log "stopping demo-api"
"${DC[@]}" stop demo-api
log "recreating the demo database"
docker exec "$db" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -X -q \
  -c "DROP DATABASE IF EXISTS pahuna WITH (FORCE)" -c "CREATE DATABASE pahuna"
"${DC[@]}" run --rm demo-migrate
"${DC[@]}" --profile tools run --rm demo-seed
# Belt and braces: the seed adds a Cynatech console account; the demo never needs it (the console is 404 there anyway).
docker exec "$db" psql -U postgres -d pahuna -v ON_ERROR_STOP=1 -X -q \
  -c "UPDATE platform_user SET active = false, deactivated_at = now()"
"${DC[@]}" up -d demo-api

for i in $(seq 1 60); do
  if docker exec "$("${DC[@]}" ps -q demo-api)" node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" 2>/dev/null; then
    log "demo reset done"; exit 0
  fi
  sleep 2
done
die "demo-api did not come back healthy; check: docker compose -p $PROJECT logs demo-api"
