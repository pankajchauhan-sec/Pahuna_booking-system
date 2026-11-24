#!/usr/bin/env bash
# Backup of the cloud database on a server set up by infra/native/install.sh (no Docker): pg_dump, encrypted with
# age to a PUBLIC key, so the server itself can't read old backups; the private key stays in D:\secure.
#
#   sudo infra/native/backup.sh       by hand; from root's crontab every night (docs/deploy-cynatech-server.md)
#
# Settings in /etc/pahuna/pahuna.env: BACKUP_AGE_RECIPIENT (age1...), BACKUP_DIR, BACKUP_KEEP_DAILY,
# BACKUP_KEEP_MONTHLY, and the off-site copy: BACKUP_OFFSITE (rclone remote:path) or BACKUP_OFFSITE_CMD (gets the file as $1).
# Exits non-zero on any failure. One log line per run on success.
set -euo pipefail

log() { printf '%s pahuna %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }
die() { log "ERROR: $*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || die "run it with sudo"
ENV_FILE=/etc/pahuna/pahuna.env
# Reads one KEY=value without running the file as shell code.
envget() { local l; l="$(grep -E "^$1=" "$ENV_FILE" | tail -n 1 || true)"; l="${l#*=}"; printf '%s' "${l%"${l##*[![:space:]]}"}"; }

DIR="$(envget BACKUP_DIR)"; DIR="${DIR:-/var/backups/pahuna}"
RECIPIENT="$(envget BACKUP_AGE_RECIPIENT)"
KEEP_DAILY="$(envget BACKUP_KEEP_DAILY)"; KEEP_DAILY="${KEEP_DAILY:-30}"
KEEP_MONTHLY="$(envget BACKUP_KEEP_MONTHLY)"; KEEP_MONTHLY="${KEEP_MONTHLY:-12}"
OFFSITE="$(envget BACKUP_OFFSITE)"
OFFSITE_CMD="$(envget BACKUP_OFFSITE_CMD)"
PGPORT="$(sed -n 's/.*[?&]port=\([0-9]*\).*/\1/p' /etc/pahuna/owner-url)"; PGPORT="${PGPORT:-5432}"

command -v age >/dev/null || die "age is not installed (apt install age)"
[[ "$RECIPIENT" == age1* ]] || die "BACKUP_AGE_RECIPIENT in $ENV_FILE must be an age public key (age1...)"
[[ "$KEEP_DAILY" =~ ^[0-9]+$ && "$KEEP_MONTHLY" =~ ^[0-9]+$ ]] || die "BACKUP_KEEP_* must be numbers"
mkdir -p "$DIR/daily" "$DIR/monthly"
chmod 700 "$DIR"

stamp="$(date -u +%Y%m%d-%H%M%S)"
out="$DIR/daily/pahuna-$stamp.dump.age"
tmp="$out.partial"
trap 'rm -f "$tmp"' EXIT

# The dump never touches the disk unencrypted: pg_dump | age > file.
(cd / && sudo -u postgres pg_dump -p "$PGPORT" -d pahuna -Fc) | age -r "$RECIPIENT" -o "$tmp"
size="$(stat -c %s "$tmp")"
(( size > 10240 )) || die "backup is only $size bytes; something is wrong"
mv "$tmp" "$out"
sha="$(sha256sum "$out" | cut -d' ' -f1)"
printf '%s  %s\n' "$sha" "$(basename "$out")" >> "$DIR/SHA256SUMS"

month="$DIR/monthly/pahuna-$(date -u +%Y%m).dump.age"
[ -e "$month" ] || cp "$out" "$month"

prune() {
  local dir="$1" keep="$2"
  ls -1 "$dir"/pahuna-*.dump.age 2>/dev/null | sort -r | tail -n +"$((keep + 1))" | while read -r old; do rm -f -- "$old"; done
}
prune "$DIR/daily" "$KEEP_DAILY"
prune "$DIR/monthly" "$KEEP_MONTHLY"

where="LOCAL ONLY: no off-site copy configured (set BACKUP_OFFSITE; one server is not a backup)"
if [ -n "$OFFSITE_CMD" ]; then
  bash -c "$OFFSITE_CMD \"\$1\"" _ "$out" || die "off-site copy failed: $OFFSITE_CMD"
  where="off-site (command)"
elif [ -n "$OFFSITE" ]; then
  command -v rclone >/dev/null || die "BACKUP_OFFSITE is set but rclone is not installed"
  rclone copy "$out" "$OFFSITE/daily/" && rclone copy "$DIR/monthly" "$OFFSITE/monthly/" || die "off-site copy to $OFFSITE failed"
  where="off-site ($OFFSITE)"
fi

log "backup ok: $(basename "$out") $((size / 1024)) KB sha256=$sha, $where"
