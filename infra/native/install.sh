#!/usr/bin/env bash
# Prepares an Ubuntu server (22.04 or newer) for the Pahuna cloud WITHOUT Docker: Node.js 22, PostgreSQL 16 and
# Caddy as ordinary Ubuntu services, like the product website. Safe to run again: it only adds what is missing and
# never touches existing data, keys or settings. Step by step: docs/deploy-cynatech-server.md.
#
#   sudo infra/native/install.sh --email ops@cynatech.in
#
# Before the first run, copy the licence key to /tmp/licence.pem (the private half of the key built into the
# offline .exe). Then, as yourself (not sudo): infra/native/deploy.sh --no-pull
#
# What it touches:
#   apt: nodejs 22 (NodeSource), postgresql-16 (PostgreSQL's own repository), caddy (Caddy's repository), git, age
#   PostgreSQL: the database "pahuna" and the role "pahuna_app" (password in /etc/pahuna/pahuna.env)
#   the system user "pahuna" (runs the service; no login, no home)
#   /etc/pahuna/pahuna.env          settings (root:pahuna 640)
#   /etc/pahuna/secrets/            licence.pem, id.key (root:pahuna 440)
#   /etc/pahuna/owner-url           how the scripts reach PostgreSQL as its owner (local socket; no password)
#   /etc/systemd/system/pahuna.service
#   /opt/pahuna/releases, /opt/pahuna/current (owned by you; deploy.sh fills them)
#   /etc/caddy/Caddyfile (the old one is saved next to it), /etc/caddy/sites/pahuna-cloud.caddy, and
#   /etc/caddy/sites/pahuna-website.caddy only if it doesn't exist yet
# It does NOT stop nginx or start Caddy: that is the switch, a separate step in the guide.
set -euo pipefail

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
die() { printf '\033[31m%s\033[0m\n' "$*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || die "Run it with sudo:  sudo infra/native/install.sh --email you@cynatech.in"
OWNER_USER="${SUDO_USER:-}"
[ -n "$OWNER_USER" ] && [ "$OWNER_USER" != root ] || die "Run it with sudo from your own account (not as root), so /opt/pahuna belongs to you."
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

EMAIL="" PROXY_FROM=""
while [ $# -gt 0 ]; do
  case "$1" in
    --email) EMAIL="$2"; shift 2 ;;
    # The address of a load balancer in front (HAProxy with send-proxy-v2): Caddy then takes each visitor's real
    # address from it (PROXY protocol), for the per-visitor limits and the audit log. Without it, every visitor would
    # look like the load balancer.
    --proxy-from) PROXY_FROM="$2"; shift 2 ;;
    *) die "Unknown option $1 (see the top of install.sh)" ;;
  esac
done
if [ -z "$EMAIL" ]; then read -rp "Email for the HTTPS certificates [ops@cynatech.in]: " EMAIL; EMAIL="${EMAIL:-ops@cynatech.in}"; fi
[[ "$EMAIL" =~ ^[^@[:space:]]+@[^@[:space:]]+\.[a-z]+$ ]] || die "That email doesn't look right: $EMAIL"

# The licence key must be there before anything else: without it no offline PC can ever activate.
if [ ! -f /etc/pahuna/secrets/licence.pem ]; then
  [ -f /tmp/licence.pem ] || die "Copy the licence key first (from your PC):  scp D:\\secure\\pahuna-licence-private.pem $OWNER_USER@<server>:/tmp/licence.pem"
  openssl pkey -in /tmp/licence.pem -noout -text 2>/dev/null | head -1 | grep -qi 'ED25519 Private-Key' \
    || die "/tmp/licence.pem is not an Ed25519 private key. Copy D:\\secure\\pahuna-licence-private.pem (not the .pub)."
fi

say "1/7 Time zone and basic tools"
timedatectl set-timezone Asia/Kolkata
apt-get update -q
apt-get install -y -q git age curl ca-certificates gnupg openssl unattended-upgrades \
  debian-keyring debian-archive-keyring apt-transport-https

say "2/7 Node.js 22"
if ! node -v 2>/dev/null | grep -q '^v22\.'; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y -q nodejs
fi
node -v

say "3/7 PostgreSQL 16"
if [ ! -x /usr/lib/postgresql/16/bin/postgres ]; then
  apt-get install -y -q postgresql-common
  /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh -y
  apt-get install -y -q postgresql-16
fi
PGPORT="$(pg_lsclusters -h | awk '$1 == "16" && $2 == "main" { print $3 }')"
[ -n "$PGPORT" ] || die "PostgreSQL 16 is installed but has no 'main' cluster (pg_lsclusters)."
systemctl enable --now postgresql >/dev/null
echo "PostgreSQL 16 on port $PGPORT (local only)"

say "4/7 Caddy (web server with automatic HTTPS)"
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -q
  # nginx still holds ports 80/443 until the switch: keep Caddy from starting during the install.
  printf '#!/bin/sh\nexit 101\n' > /usr/sbin/policy-rc.d && chmod 755 /usr/sbin/policy-rc.d
  trap 'rm -f /usr/sbin/policy-rc.d' EXIT
  apt-get install -y -q caddy
  rm -f /usr/sbin/policy-rc.d
fi
if systemctl is-active -q nginx; then systemctl disable --now caddy >/dev/null 2>&1 || true; fi
caddy version

say "5/7 The pahuna user, folders and secret files"
id pahuna >/dev/null 2>&1 || useradd --system --user-group --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin pahuna
install -d -o root -g root -m 755 /etc/pahuna
install -d -o root -g pahuna -m 750 /etc/pahuna/secrets
install -d -o root -g pahuna -m 750 /etc/pahuna/secrets/uidai
install -d -o "$OWNER_USER" -g "$OWNER_USER" -m 755 /opt/pahuna /opt/pahuna/releases
if [ ! -f /etc/pahuna/secrets/licence.pem ]; then
  install -o root -g pahuna -m 440 /tmp/licence.pem /etc/pahuna/secrets/licence.pem
  shred -u /tmp/licence.pem 2>/dev/null || rm -f /tmp/licence.pem
fi
if [ ! -f /etc/pahuna/secrets/id.key ]; then
  (umask 077; openssl rand -base64 32 > /etc/pahuna/secrets/id.key)
  chown root:pahuna /etc/pahuna/secrets/id.key && chmod 440 /etc/pahuna/secrets/id.key
  echo "Made a new guest ID key. Copy it to D:\\secure too (step in the guide): without it, a restored backup's passports can't be read."
fi
echo "Licence public key (must match D:\\secure\\pahuna-licence-private.pem.pub):"
openssl pkey -in /etc/pahuna/secrets/licence.pem -pubout

say "6/7 Database and settings"
if [ -f /etc/pahuna/pahuna.env ]; then
  APP_PW="$(sed -n 's|^DATABASE_URL=postgres://pahuna_app:\([^@]*\)@.*|\1|p' /etc/pahuna/pahuna.env)"
  [ -n "$APP_PW" ] || die "/etc/pahuna/pahuna.env has no DATABASE_URL for pahuna_app; fix it by hand."
else
  APP_PW="$(openssl rand -base64 48 | tr -dc 'A-Za-z0-9' | cut -c1-32)"
fi
# The role first, with its password, so the first migration (which creates it only if missing) keeps it.
# The password goes in on stdin, never on a command line.
{
  echo "SELECT 'CREATE ROLE pahuna_app LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'pahuna_app')\\gexec"
  echo "ALTER ROLE pahuna_app PASSWORD '$APP_PW';"
  echo "SELECT 'CREATE DATABASE pahuna' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'pahuna')\\gexec"
} | (cd / && sudo -u postgres psql -q -p "$PGPORT" -v ON_ERROR_STOP=1 -d postgres >/dev/null)
echo "postgresql:///pahuna?host=/var/run/postgresql&port=$PGPORT&user=postgres" > /etc/pahuna/owner-url
chmod 644 /etc/pahuna/owner-url

if [ ! -f /etc/pahuna/pahuna.env ]; then
  (umask 027; cat > /etc/pahuna/pahuna.env <<EOF
# Pahuna cloud settings, read by the pahuna service. After a change:  sudo systemctl restart pahuna
# One KEY=value per line, no quotes, no comments after a value.
DATABASE_URL=postgres://pahuna_app:$APP_PW@127.0.0.1:$PGPORT/pahuna
BASE_DOMAINS=cynatech.in
APP_ORIGIN_TEMPLATE=https://{slug}.cynatech.in
COOKIE_SECURE=true
SESSION_HOURS=12
INVITE_HOURS=72

# WhatsApp (Meta: WhatsApp, API setup; a permanent system-user token). The template has one {{1}} in its body.
# TEMPLATE_LANG is the template's language code exactly as created (en or en_US). CYNATECH_WHATSAPP is the team's
# own number for owners' "forgot password" requests; it must not be the number that sends.
WHATSAPP_TOKEN=
WHATSAPP_PHONE_ID=
WHATSAPP_TEMPLATE=
WHATSAPP_TEMPLATE_LANG=
CYNATECH_WHATSAPP=

# Email (optional): smtps://user:pass@host:465
SMTP_URL=
SMTP_FROM=

# UIDAI certificate for Aadhaar Secure QR (D-57), once it is in /etc/pahuna/secrets/uidai/
AADHAAR_QR_CERT_FILE=

# Backups (infra/native/backup.sh). The age PUBLIC key (age1...); the private key stays in D:\\secure.
BACKUP_AGE_RECIPIENT=
BACKUP_DIR=/var/backups/pahuna
BACKUP_KEEP_DAILY=30
BACKUP_KEEP_MONTHLY=12
BACKUP_OFFSITE=
BACKUP_OFFSITE_CMD=
EOF
  )
  chown root:pahuna /etc/pahuna/pahuna.env && chmod 640 /etc/pahuna/pahuna.env
fi

say "7/7 Service and web server settings"
install -o root -g root -m 644 "$HERE/pahuna.service" /etc/systemd/system/pahuna.service
systemctl daemon-reload
systemctl enable pahuna >/dev/null 2>&1

install -d -m 755 /etc/caddy/sites
[ -z "$PROXY_FROM" ] || [[ "$PROXY_FROM" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]] || die "--proxy-from takes one IPv4 address, like 192.168.29.205"
PROXY_BLOCK=""
[ -n "$PROXY_FROM" ] && PROXY_BLOCK="	# Visitors come through the load balancer at $PROXY_FROM, which says who they are (PROXY protocol).
	servers {
		listener_wrappers {
			proxy_protocol {
				timeout 5s
				allow $PROXY_FROM/32
			}
			tls
		}
	}"
if ! grep -qs 'on_demand_tls' /etc/caddy/Caddyfile; then
  [ -f /etc/caddy/Caddyfile ] && cp /etc/caddy/Caddyfile "/etc/caddy/Caddyfile.before-pahuna-$(date +%Y%m%d-%H%M%S)"
  cat > /etc/caddy/Caddyfile <<EOF
{
	email $EMAIL
$PROXY_BLOCK
	# A hotel's HTTPS certificate is requested on its first visit, only after Pahuna confirms the hotel exists.
	on_demand_tls {
		ask http://127.0.0.1:3000/api/health/tls
	}
}

# Each project on this server has its own file here: pahuna-website.caddy and pahuna-cloud.caddy.
import /etc/caddy/sites/*.caddy
EOF
fi
install -m 644 "$HERE/pahuna-cloud.caddy" /etc/caddy/sites/pahuna-cloud.caddy
[ -f /etc/caddy/sites/pahuna-website.caddy ] || install -m 644 "$HERE/pahuna-website.caddy" /etc/caddy/sites/pahuna-website.caddy
install -d -o caddy -g caddy -m 755 /var/log/caddy
(cd / && sudo -u caddy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null) && echo "Caddy settings OK"
chown -R caddy:caddy /var/log/caddy

if command -v ufw >/dev/null && ufw status | grep -q 'Status: active'; then
  ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null; ufw allow 443/udp >/dev/null
fi

say "Done. Next, as yourself (not sudo):  cd /opt/pahuna/app && infra/native/deploy.sh --no-pull"
echo "Settings to fill in (WhatsApp etc.):  sudo nano /etc/pahuna/pahuna.env"
