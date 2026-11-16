#!/usr/bin/env bash
# Publishes the product website (pahuna.cynatech.in) on the website server. Run from the repository checkout there.
#   infra/site/deploy.sh             pull, rebuild the image, restart (a few seconds; certificates are kept)
#   infra/site/deploy.sh --no-pull   publish what is checked out
# The Pahuna server (hotels, console, live demo hotel) is not touched: it has its own infra/scripts/deploy.sh.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."

pull=1
for a in "$@"; do
  case "$a" in
    --no-pull) pull=0 ;;
    *) echo "unknown option $a" >&2; exit 1 ;;
  esac
done

[ -f infra/site/.env ] || { echo "infra/site/.env is missing: copy infra/site/.env.example and fill it in" >&2; exit 1; }
if [ "$pull" = 1 ]; then git pull --ff-only; fi
export PAHUNA_TAG="$(git rev-parse --short HEAD)"
COMPOSE=(docker compose --env-file infra/site/.env -f infra/site/docker-compose.yml)
"${COMPOSE[@]}" build site
"${COMPOSE[@]}" up -d site
for i in $(seq 1 30); do
  if curl -fsS -o /dev/null "https://$(grep -E '^SITE_HOST=' infra/site/.env | cut -d= -f2 | sed 's/ .*//' | grep . || echo pahuna.cynatech.in)/"; then
    echo "website up ($PAHUNA_TAG)"; exit 0
  fi
  sleep 2
done
echo "the website did not answer in 60 s: docker compose -f infra/site/docker-compose.yml logs site" >&2; exit 1
