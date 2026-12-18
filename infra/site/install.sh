#!/usr/bin/env bash
# Installs or updates the Pahuna product website (site + clickable demo) on an Ubuntu server, without Docker.
# Run it from inside the unpacked package (made by `node infra/site/pack.mjs`):
#
#   sudo ./install.sh                                  first time: asks for the address and email
#   sudo ./install.sh                                  later updates: reuses the saved settings
#   sudo ./install.sh --api admin.cynatech.in          once the Pahuna software is live: forward the enquiry form to it
#   sudo ./install.sh --no-api                         stop forwarding (the form offers WhatsApp instead)
#
# What it touches, and nothing else:
#   /var/www/pahuna-website/releases/<time>/      this version's files (site/, demo/, brand/); old versions are kept
#   /var/www/pahuna-website/current               a link to the version being served (switching it is instant)
#   /etc/caddy/sites/pahuna-website.caddy         the website's own Caddy settings
#   /etc/caddy/Caddyfile                          only if it doesn't yet load /etc/caddy/sites/*.caddy (the old one is
#                                                 saved next to it first)
#   /etc/pahuna-website.conf                      the saved address, email and API settings
# The Pahuna software, when it comes to this server, gets its own folder and its own /etc/caddy/sites/<name>.caddy,
# so updating one never changes the other.
set -euo pipefail

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
die() { printf '\033[31m%s\033[0m\n' "$*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || die "Run it with sudo:  sudo ./install.sh"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
for d in site demo brand; do [ -d "$HERE/$d" ] || die "$HERE/$d is missing: run this from inside the unpacked package."; done

CONF=/etc/pahuna-website.conf
DOMAIN="" EMAIL="" API=""
# shellcheck disable=SC1090
[ -f "$CONF" ] && . "$CONF"
while [ $# -gt 0 ]; do
  case "$1" in
    --domain) DOMAIN="$2"; shift 2 ;;
    --email) EMAIL="$2"; shift 2 ;;
    --api) API="$2"; shift 2 ;;
    --no-api) API=""; shift ;;
    *) die "Unknown option $1 (see the top of install.sh)" ;;
  esac
done
if [ -z "$DOMAIN" ]; then read -rp "Website address [pahuna.cynatech.in]: " DOMAIN; DOMAIN="${DOMAIN:-pahuna.cynatech.in}"; fi
if [ -z "$EMAIL" ]; then read -rp "Email for the HTTPS certificate [ops@cynatech.in]: " EMAIL; EMAIL="${EMAIL:-ops@cynatech.in}"; fi
[[ "$DOMAIN" =~ ^[a-z0-9.-]+$ ]] || die "That address doesn't look right: $DOMAIN"
[[ -z "$API" || "$API" =~ ^[a-z0-9.-]+(:[0-9]+)?$ ]] || die "That API address doesn't look right: $API"
printf 'DOMAIN=%q\nEMAIL=%q\nAPI=%q\n' "$DOMAIN" "$EMAIL" "$API" > "$CONF"

# 1. Caddy, from Caddy's own Ubuntu repository (security updates come with apt upgrade)
if ! command -v caddy >/dev/null; then
  say "Installing Caddy (web server with automatic HTTPS)…"
  apt-get update -q
  apt-get install -y -q debian-keyring debian-archive-keyring apt-transport-https curl gnupg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -q && apt-get install -y -q caddy
fi

# 2. This version's files, then switch the link (visitors never see a half-copied site)
say "Copying the website…"
REL="/var/www/pahuna-website/releases/$(date +%Y%m%d-%H%M%S)"
mkdir -p "$REL"
cp -r "$HERE/site" "$HERE/demo" "$HERE/brand" "$REL/"
[ -f "$HERE/VERSION" ] && cp "$HERE/VERSION" "$REL/"
chmod -R a+rX "$REL"
ln -sfn "$REL" /var/www/pahuna-website/current.new && mv -Tf /var/www/pahuna-website/current.new /var/www/pahuna-website/current

# 3. Caddy settings: one file per project under /etc/caddy/sites
mkdir -p /etc/caddy/sites
if ! grep -qs '^import /etc/caddy/sites/\*.caddy' /etc/caddy/Caddyfile; then
  [ -f /etc/caddy/Caddyfile ] && cp /etc/caddy/Caddyfile "/etc/caddy/Caddyfile.before-pahuna-$(date +%Y%m%d-%H%M%S)"
  cat > /etc/caddy/Caddyfile <<EOF
{
	email $EMAIL
}

# Each project on this server has its own file here: pahuna-website.caddy now, the Pahuna software later.
import /etc/caddy/sites/*.caddy
EOF
fi
if [ -n "$API" ]; then
  ENQUIRY="reverse_proxy https://$API {
			header_up Host {upstream_hostport}
			lb_try_duration 5s
		}"
else
  ENQUIRY="respond \"The enquiry service is not set up yet.\" 503"
fi
cat > /etc/caddy/sites/pahuna-website.caddy <<EOF
# The Pahuna product website and its clickable demo. Written by install.sh: change it by running install.sh again.
$DOMAIN {
	header {
		Strict-Transport-Security "max-age=31536000; includeSubDomains"
		X-Content-Type-Options nosniff
		Referrer-Policy strict-origin-when-cross-origin
		Permissions-Policy "camera=(self), microphone=(), geolocation=(), payment=()"
		Content-Security-Policy "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: https:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
		-Server
	}
	encode zstd gzip
	# The enquiry form. Until the Pahuna software is live this answers 503 and the form offers WhatsApp instead;
	# with --api it is forwarded over HTTPS to the Pahuna server, with what the page and the demo read from it
	# (/api/site: prices and the clients shown; without it they keep the prices written in the page).
	@pahuna path /api/enquiry /api/site/*
	handle @pahuna {
		$ENQUIRY
	}
	handle /api/* {
		respond 404
	}
	handle_path /demo/* {
		root * /var/www/pahuna-website/current/demo
		file_server
	}
	handle_path /brand/* {
		root * /var/www/pahuna-website/current/brand
		file_server
	}
	handle {
		root * /var/www/pahuna-website/current/site
		try_files {path} {path}.html
		file_server
	}
	log {
		output file /var/log/caddy/pahuna-website.log {
			roll_size 10MiB
			roll_keep 5
		}
	}
}
EOF
mkdir -p /var/log/caddy && chown caddy:caddy /var/log/caddy 2>/dev/null || true

say "Checking the settings…"
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
systemctl enable --now caddy >/dev/null
systemctl reload caddy

# 4. Firewall: only if ufw is on (the certificate needs 80 and 443 open)
if command -v ufw >/dev/null && ufw status | grep -q 'Status: active'; then ufw allow 80/tcp >/dev/null; ufw allow 443 >/dev/null; fi

say "Done: https://$DOMAIN  (demo: https://$DOMAIN/demo/?tour)"
echo "Version: $(cat "$REL/VERSION" 2>/dev/null || echo unknown) in $REL"
[ -z "$API" ] && echo "Enquiry form: not connected yet (visitors are offered WhatsApp). Later: sudo ./install.sh --api admin.cynatech.in"
echo "The first visit can take a minute while the HTTPS certificate is issued (the address must already point to this server)."
echo "Older versions stay in /var/www/pahuna-website/releases/. To go back: sudo ln -sfn <that folder> /var/www/pahuna-website/current"
