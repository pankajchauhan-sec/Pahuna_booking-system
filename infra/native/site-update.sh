#!/usr/bin/env bash
# Puts a new version of the product website (pahuna.cynatech.in: the site, the clickable demo, the logos) on a server
# set up by infra/native/install.sh, where the website and the Pahuna cloud share one Caddy. Run it as yourself:
#
#   (on your PC)      node infra/site/pack.mjs
#                     scp -P 2222 dist/pahuna-website.tar.gz pankaj@103.182.161.253:/tmp/
#   (on the server)   /opt/pahuna/app/infra/native/site-update.sh /tmp/pahuna-website.tar.gz
#
# Each version goes into its own folder, /var/www/pahuna-website/releases/<time>; `current` points to the one served,
# so the switch is one step and the previous version is one command away (printed at the end). The five newest are
# kept. It doesn't touch the web server settings: those come with the cloud (deploy.sh installs pahuna-website.caddy).
# Don't run the package's own install.sh on this server: it is for a server that has only the website.
set -euo pipefail

log() { printf '%s website %s\n' "$(date +%H:%M:%S)" "$*"; }
die() { log "ERROR: $*" >&2; exit 1; }
[ "$(id -u)" != 0 ] || die "Run it as yourself, not with sudo: it asks for sudo where needed."
PKG="${1:-}"
[ -n "$PKG" ] && [ -r "$PKG" ] || die "usage: site-update.sh /tmp/pahuna-website.tar.gz"
BASE=/var/www/pahuna-website
REL="$BASE/releases/$(date +%Y%m%d-%H%M%S)"

TMP="$(mktemp -d)"
trap 'rm -rf -- "$TMP"' EXIT
tar -xzf "$PKG" -C "$TMP"
SRC="$TMP/pahuna-website"
[ -f "$SRC/site/index.html" ] && [ -f "$SRC/demo/index.html" ] && [ -d "$SRC/brand" ] || die "$PKG is not a package from infra/site/pack.mjs"
log "installing $(cat "$SRC/VERSION" 2>/dev/null || echo 'a package without VERSION')"

if [ -e "$BASE/current" ] && [ ! -L "$BASE/current" ]; then
  die "$BASE/current is a folder, not a link. Once: sudo mkdir -p $BASE/releases && sudo mv $BASE/current $BASE/releases/first && sudo ln -s $BASE/releases/first $BASE/current   then run this again."
fi
sudo mkdir -p "$BASE/releases"
sudo mkdir "$REL"
sudo cp -r "$SRC/site" "$SRC/demo" "$SRC/brand" "$REL/"
[ -f "$SRC/VERSION" ] && sudo cp "$SRC/VERSION" "$REL/VERSION"
sudo chmod -R a+rX "$REL"

PREVIOUS="$(readlink -f "$BASE/current" 2>/dev/null || true)"
sudo ln -sfn "$REL" "$BASE/current.new"
sudo mv -Tf "$BASE/current.new" "$BASE/current"

code="$(curl -s -o /dev/null -w '%{http_code}' -m 10 --resolve pahuna.cynatech.in:443:127.0.0.1 https://pahuna.cynatech.in/ || true)"
[ "$code" = 200 ] || log "WARNING: https://pahuna.cynatech.in/ answered $code from this server (check: systemctl status caddy)"

ls -1d "$BASE"/releases/*/ 2>/dev/null | sort | head -n -5 | while read -r old; do
  [ "$(readlink -f "$old")" = "$(readlink -f "$BASE/current")" ] || sudo rm -rf -- "$old"
done
log "serving $(basename "$REL")"
[ -n "$PREVIOUS" ] && [ -d "$PREVIOUS" ] && log "to go back: sudo ln -sfn $PREVIOUS $BASE/current"
true
