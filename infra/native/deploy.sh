#!/usr/bin/env bash
# Builds and runs a new version of the Pahuna cloud on a server set up by infra/native/install.sh (no Docker).
# Run it as yourself (not sudo) from the checkout; it asks for sudo where it needs it.
#
#   git pull                             (once the pull hook is installed, below) the same as deploy.sh
#   infra/native/deploy.sh               git pull (fast-forward only), build, back up, migrate, switch, restart
#   infra/native/deploy.sh --no-pull     build what is checked out (the first time, or after `git checkout <tag>`)
#   infra/native/deploy.sh --no-backup   skip the backup before migrating (not recommended)
#   infra/native/deploy.sh --web /tmp/pahuna-web.tar.gz
#                                        use a screens package built on a PC (infra/native/pack-web.mjs)
#   infra/native/deploy.sh --build-screens
#                                        build the screens on this server (needs a CPU with AVX2)
#
# The screens: GitHub builds them for every push to main or staging (.github/workflows/screens.yml), because the
# build tools need AVX2 and this server's CPU (a 2012 Xeon) has none: they crash with "Illegal instruction". The
# running app doesn't need AVX2. By default this script downloads the package that matches the checkout from
# the release "screens" (waiting up to 20 minutes if GitHub is still building it). The package must be built from
# the same screens' sources as the checkout (checked; a change only to the API or the scripts needs no new package).
# For a private repository, put a read-only GitHub token in /etc/pahuna/github-token (sudo, mode 600).
#
# The website (pahuna.cynatech.in) is updated at the end too, when its files changed (infra/site/pack.mjs, then
# site-update.sh). No PC step and no scp for it either.
#
# Every run also installs .git/hooks/post-merge in this checkout, so a plain `git pull` that brings new commits
# runs this script by itself (with --no-pull). A pull that finds nothing new does nothing.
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

pull=1 backup=1 web="" build_screens=0
while [ $# -gt 0 ]; do
  case "$1" in
    --no-pull) pull=0; shift ;;
    --no-backup) backup=0; shift ;;
    --web) web="${2:-}"; [ -n "$web" ] || die "--web needs the package file"; shift 2 ;;
    --build-screens) build_screens=1; shift ;;
    *) die "unknown option $1" ;;
  esac
done
if [ -n "$web" ]; then
  web="$(readlink -f "$web")"
  [ -r "$web" ] || die "cannot read $web"
fi

cd "$APP"
export PAHUNA_DEPLOYING=1   # the pull hook below does nothing while this script runs (no deploy inside a deploy)

# A plain `git pull` on the server deploys too. Only this checkout gets the hook; it is rewritten on every run.
hook="$(git rev-parse --git-path hooks)/post-merge"
mkdir -p "$(dirname "$hook")"
cat > "$hook" <<'HOOK'
#!/usr/bin/env bash
# Installed by infra/native/deploy.sh: a `git pull` that brought new commits deploys them.
[ -z "${PAHUNA_DEPLOYING:-}" ] || exit 0
[ "$(git rev-parse --abbrev-ref HEAD)" = main ] || { echo "pahuna: not on main, so not deploying"; exit 0; }
exec "$(git rev-parse --show-toplevel)/infra/native/deploy.sh" --no-pull
HOOK
chmod 755 "$hook"

if [ "$pull" = 1 ]; then
  [ -z "$(git status --porcelain --untracked-files=no)" ] || die "the checkout has local changes; fix them first (git status)"
  git pull --ff-only
fi
[ -z "$(git status --porcelain --untracked-files=no)" ] || log "note: the checkout has local changes (git status); they are built as they are"
COMMIT="$(git rev-parse --short HEAD)"
REL="$RELEASES/$(date +%Y%m%d-%H%M%S)-$COMMIT"

WEBTMP="" DOWNLOADED=""
trap 'if [ -n "$WEBTMP" ]; then rm -rf -- "$WEBTMP"; fi; if [ -n "$DOWNLOADED" ]; then rm -f -- "$DOWNLOADED"; fi' EXIT

# Downloads this checkout's screens package from GitHub's release "screens" into $DOWNLOADED.
fetch_screens() {
  local name repo api auth=() url i
  name="$(infra/native/screens-key.sh)"
  repo="$(git remote get-url origin | sed -E 's#^(https://github\.com/|git@github\.com:)##; s#\.git$##')"
  api="https://api.github.com/repos/$repo/releases/tags/screens"
  if sudo test -s /etc/pahuna/github-token 2>/dev/null; then auth=(-H "Authorization: Bearer $(sudo cat /etc/pahuna/github-token)"); fi
  log "getting the screens from GitHub ($name)"
  for i in $(seq 1 60); do
    url="$(curl -fsS -m 20 "${auth[@]}" -H 'Accept: application/vnd.github+json' "$api" 2>/dev/null |
      node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const a=(JSON.parse(s).assets||[]).find(a=>a.name===process.argv[1]);if(a)console.log(a.url)})' "$name" || true)"
    [ -n "$url" ] && break
    [ "$i" = 1 ] && log "GitHub is still building them (Actions → Screens package); waiting, up to 20 minutes"
    sleep 20
  done
  [ -n "$url" ] || die "no screens package $name on GitHub. Check github.com/$repo/actions (Screens package) for this commit; re-run it there, then run this again."
  DOWNLOADED="$(mktemp --suffix=.tar.gz)"
  curl -fsSL -m 300 "${auth[@]}" -H 'Accept: application/octet-stream' -o "$DOWNLOADED" "$url" || die "the download of $name failed; run this again"
  web="$DOWNLOADED"
}
if [ -z "$web" ] && [ "$build_screens" = 0 ]; then fetch_screens; fi

# The screens: from a package (GitHub's or a PC's, checked against this checkout), or built here.
if [ -n "$web" ]; then
  WEBTMP="$(mktemp -d)"
  tar -xzf "$web" -C "$WEBTMP"
  [ -f "$WEBTMP/SOURCE" ] && [ -f "$WEBTMP/web/index.html" ] || die "$web is not a package from infra/native/pack-web.mjs"
  # Same line as pack-web.mjs: git's hashes of the screens' sources. Equal hashes, identical sources.
  here="$(git rev-parse HEAD:apps/web HEAD:packages/domain HEAD:pnpm-lock.yaml | paste -sd ' ')"
  if [ "$(head -n 1 "$WEBTMP/SOURCE" | tr -d '\r')" != "$here" ]; then
    die "the screens package was built from other sources (commit $(head -c 7 "$WEBTMP/COMMIT" 2>/dev/null)) than the server's $COMMIT. Run infra/native/deploy.sh without --web to use GitHub's package."
  fi
  log "building $COMMIT (the API; the screens come ready-built)"
  "${PNPM[@]}" install --frozen-lockfile --filter "@pahuna/api..."
  "${PNPM[@]}" --filter "@pahuna/api..." run build
else
  log "building $COMMIT (a few minutes; longer the first time)"
  "${PNPM[@]}" install --frozen-lockfile --filter "@pahuna/api..." --filter "@pahuna/web..."
  "${PNPM[@]}" --filter "@pahuna/api..." --filter "@pahuna/web" run build     || die "the build failed. If it said \"Illegal instruction\", this CPU has no AVX2: run infra/native/deploy.sh without --build-screens (the screens then come from GitHub)."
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
# The product website (pahuna.cynatech.in) comes from the same checkout: packed here (only a copy of files, no build
# tools) and put in place by site-update.sh, but only when its files changed since the last time.
site_source="$(git rev-parse HEAD:apps/site HEAD:design/prototypes/v2 HEAD:design/brand HEAD:infra/site | paste -sd ' ')"
if [ "$(cat /opt/pahuna/website-source 2>/dev/null)" != "$site_source" ]; then
  log "updating the website"
  node infra/site/pack.mjs >/dev/null || die "packing the website failed (the app itself is updated)"
  infra/native/site-update.sh "$APP/dist/pahuna-website.tar.gz" || die "the website update failed (the app itself is updated)"
  printf '%s
' "$site_source" > /opt/pahuna/website-source
else
  log "the website has not changed"
fi

log "running $COMMIT: $(curl -fsS -m 3 http://127.0.0.1:3000/api/health)"
