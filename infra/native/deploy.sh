#!/usr/bin/env bash
# Builds and runs a new version of the Pahuna cloud on a server set up by infra/native/install.sh (no Docker).
# Run it as yourself (not sudo) from the checkout; it asks for sudo where it needs it.
#
#   infra/native/deploy.sh               git pull (fast-forward only), build, back up, migrate, switch, restart
#   infra/native/deploy.sh --no-pull     build what is checked out (the first time, or after `git checkout <tag>`)
#   infra/native/deploy.sh --no-backup   skip the backup before migrating (not recommended)
#   infra/native/deploy.sh --web /tmp/pahuna-web.tar.gz
#                                        use the screens built on a PC (infra/native/pack-web.mjs) instead of
#                                        building them here. Needed on a CPU without AVX2 (the website's server,
#                                        a 2012 Xeon): the build tools crash there with "Illegal instruction";
#                                        the running app itself doesn't need AVX2. The package must be built from
#                                        the same screens' sources as the server's checkout (checked; a change
#                                        only to the API or the scripts needs no new package).
#
# Each version is built into its own folder, /opt/pahuna/releases/<time>-<commit>; /opt/pahuna/current points to
# the one being served. The restart takes a few seconds; Caddy holds requests meanwhile, and offline PCs retry
# anyway. If the new version doesn't answer its health check, the previous one is put back automatically.
# The five newest release folders are kept; older ones are deleted.
set -euo pipefail

log() { printf '%s pahuna %s\n' "$(date +%H:%M:%S)" "$*"; }
die() { log "ERROR: $*" >&2; exit 1; }
[ "$(id -u)" != 0 ] || die "Run it as yourself, not with sudo: it asks for sudo where needed."
APP="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
RELEASES=/opt/pahuna/releases
CURRENT=/opt/pahuna/current
PNPM=(npx -y pnpm@10.34.9)
[ -r /etc/pahuna/owner-url ] && [ -d "$RELEASES" ] || die "Run the setup first:  sudo infra/native/install.sh"
OWNER_URL="$(cat /etc/pahuna/owner-url)"

pull=1 backup=1 web=""
while [ $# -gt 0 ]; do
  case "$1" in
    --no-pull) pull=0; shift ;;
    --no-backup) backup=0; shift ;;
    --web) web="${2:-}"; [ -n "$web" ] || die "--web needs the package file"; shift 2 ;;
    *) die "unknown option $1" ;;
  esac
done
if [ -n "$web" ]; then
  web="$(readlink -f "$web")"
  [ -r "$web" ] || die "cannot read $web"
fi

cd "$APP"
if [ "$pull" = 1 ]; then
  [ -z "$(git status --porcelain --untracked-files=no)" ] || die "the checkout has local changes; fix them first (git status)"
  git pull --ff-only
fi
COMMIT="$(git rev-parse --short HEAD)"
REL="$RELEASES/$(date +%Y%m%d-%H%M%S)-$COMMIT"

# The screens: from the PC's package (checked against this checkout's commit), or built here.
WEBTMP=""
trap 'if [ -n "$WEBTMP" ]; then rm -rf -- "$WEBTMP"; fi' EXIT
if [ -n "$web" ]; then
  WEBTMP="$(mktemp -d)"
  tar -xzf "$web" -C "$WEBTMP"
  [ -f "$WEBTMP/SOURCE" ] && [ -f "$WEBTMP/web/index.html" ] || die "$web is not a package from infra/native/pack-web.mjs"
  # Same line as pack-web.mjs: git's hashes of the screens' sources. Equal hashes, identical sources.
  here="$(git rev-parse HEAD:apps/web HEAD:packages/domain HEAD:pnpm-lock.yaml | paste -sd ' ')"
  if [ "$(head -n 1 "$WEBTMP/SOURCE" | tr -d '\r')" != "$here" ]; then
    die "the screens package was built from other sources (commit $(head -c 7 "$WEBTMP/COMMIT" 2>/dev/null)) than the server's $COMMIT. On the PC: git checkout main && git pull, then node infra/native/pack-web.mjs again."
  fi
  log "building $COMMIT (the API; the screens come from the PC)"
  "${PNPM[@]}" install --frozen-lockfile --filter "@pahuna/api..."
  "${PNPM[@]}" --filter "@pahuna/api..." run build
else
  log "building $COMMIT (a few minutes; longer the first time)"
  "${PNPM[@]}" install --frozen-lockfile --filter "@pahuna/api..." --filter "@pahuna/web..."
  "${PNPM[@]}" --filter "@pahuna/api..." --filter "@pahuna/web" run build     || die "the build failed. If it said \"Illegal instruction\", this CPU has no AVX2: build the screens on a PC (node infra/native/pack-web.mjs) and run this again with --web <package>."
fi
"${PNPM[@]}" --filter @pahuna/api deploy --prod "$REL" --legacy
if [ -n "$web" ]; then cp -r "$WEBTMP/web" "$REL/web"; else cp -r apps/web/dist "$REL/web"; fi
install -m 755 infra/docker-entrypoint.sh "$REL/start.sh"
git rev-parse HEAD > "$REL/COMMIT"
chmod -R a+rX "$REL"        # the service (user pahuna) and the migration (user postgres) read it
[ -f "$REL/dist/main.js" ] && [ -f "$REL/web/index.html" ] || die "the build is incomplete ($REL)"

if [ "$backup" = 1 ] && sudo grep -qE '^BACKUP_AGE_RECIPIENT=age1' /etc/pahuna/pahuna.env; then
  log "backing up before migrating"
  sudo "$APP/infra/native/backup.sh"
fi

# Migrations keep working with the version still running (they only add), so they go first.
log "migrating the database"
(cd "$REL" && sudo -u postgres env DATABASE_OWNER_URL="$OWNER_URL" node -e \
  "import('@pahuna/db').then(m => m.migrate(process.env.DATABASE_OWNER_URL, console.log)).catch(e => { console.error(e.message); process.exit(1); })")

PREVIOUS="$(readlink -f "$CURRENT" 2>/dev/null || true)"
switch_to() { ln -sfn "$1" "$CURRENT.new" && mv -Tf "$CURRENT.new" "$CURRENT"; }
healthy() {
  local i
  for i in $(seq 1 45); do
    curl -fsS -m 3 http://127.0.0.1:3000/api/health >/dev/null 2>&1 && return 0
    sleep 2
  done
  return 1
}

log "switching to $(basename "$REL")"
switch_to "$REL"
sudo systemctl restart pahuna
if ! healthy; then
  if [ -n "$PREVIOUS" ] && [ -d "$PREVIOUS" ]; then
    log "the new version did not start; putting back $(basename "$PREVIOUS")"
    switch_to "$PREVIOUS"; sudo systemctl restart pahuna
  fi
  die "the new version did not answer /api/health. See: journalctl -u pahuna -n 80 --no-pager"
fi

# The web server settings come from git too: the cloud's, and the website's (its /api/site and enquiry routes go to
# this service, so they change with it).
sudo install -m 644 infra/native/pahuna-cloud.caddy /etc/caddy/sites/pahuna-cloud.caddy
sudo install -m 644 infra/native/pahuna-website.caddy /etc/caddy/sites/pahuna-website.caddy
(cd / && sudo -u caddy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null) || die "the Caddy settings don't validate (the app itself is updated)"
if systemctl is-active -q caddy; then sudo systemctl reload caddy; fi

ls -1d "$RELEASES"/*/ 2>/dev/null | sort | head -n -5 | while read -r old; do
  [ "$(readlink -f "$old")" = "$(readlink -f "$CURRENT")" ] || rm -rf -- "$old"
done
log "running $COMMIT: $(curl -fsS -m 3 http://127.0.0.1:3000/api/health)"
