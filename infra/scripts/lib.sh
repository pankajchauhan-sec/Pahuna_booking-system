# Shared helpers for the server scripts (sourced, not run). Bash only.
# ROOT is the repo checkout on the server (the folder that holds .env).

ROOT="${PAHUNA_ROOT:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)}"
ENV_FILE="${PAHUNA_ENV_FILE:-$ROOT/.env}"
COMPOSE=(docker compose --env-file "$ENV_FILE" -f "$ROOT/infra/docker-compose.yml" --profile cloud)

log() { printf '%s pahuna %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }
die() { log "ERROR: $*" >&2; exit 1; }

# Reads one KEY=value from .env without running the file as shell code (values may hold { } and comments).
envget() {
  local key="$1" line
  [ -r "$ENV_FILE" ] || die "cannot read $ENV_FILE"
  line="$(grep -E "^${key}=" "$ENV_FILE" | tail -n 1 || true)"
  line="${line#*=}"
  line="${line%%[[:space:]]#*}"            # drop a trailing "   # comment"
  line="${line%"${line##*[![:space:]]}"}"  # trim trailing spaces
  printf '%s' "$line"
}

# Cloudflare Tunnel line (no static IP / CGNAT): PAHUNA_TUNNEL=1 in .env adds the cloudflared container.
if [ -r "$ENV_FILE" ] && [ "$(envget PAHUNA_TUNNEL)" = 1 ]; then COMPOSE+=(--profile tunnel); fi

# Waits until a container's Docker health check says "healthy" (or fails after $2 seconds).
wait_healthy() {
  local svc="$1" limit="${2:-120}" id status i
  id="$("${COMPOSE[@]}" ps -q "$svc")"
  [ -n "$id" ] || die "$svc is not running"
  for ((i = 0; i < limit; i += 2)); do
    status="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$id")"
    [ "$status" = healthy ] && { log "$svc is healthy"; return 0; }
    [ "$status" = none ] && die "$svc has no health check"
    sleep 2
  done
  die "$svc did not become healthy in ${limit}s (last: $status). Check: docker compose logs $svc"
}
