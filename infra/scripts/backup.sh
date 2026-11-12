#!/usr/bin/env bash
# Nightly backup of the cloud database: pg_dump (custom format), encrypted with age to a PUBLIC key, so the server
# itself can't read old backups; the private key stays with Cynatech, offline (docs/deploy.md, "Backups").
#
#   infra/scripts/backup.sh            run from cron, e.g.  30 2 * * *  (02:30 server time; set the server to IST)
#
# Keeps BACKUP_KEEP_DAILY daily files and BACKUP_KEEP_MONTHLY monthly ones (the first backup of each month).
# Off-site copy (essential: the cloud runs on one physical server): BACKUP_OFFSITE_CMD "<command>" (gets the file as $1), or BACKUP_OFFSITE=<rclone remote:path>.
# Exits non-zero on any failure, so cron mail / a monitor sees it. One log line per run on success.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

DIR="$(envget BACKUP_DIR)"; DIR="${DIR:-/var/backups/pahuna}"
RECIPIENT="$(envget BACKUP_AGE_RECIPIENT)"
KEEP_DAILY="$(envget BACKUP_KEEP_DAILY)"; KEEP_DAILY="${KEEP_DAILY:-30}"
KEEP_MONTHLY="$(envget BACKUP_KEEP_MONTHLY)"; KEEP_MONTHLY="${KEEP_MONTHLY:-12}"
OFFSITE="$(envget BACKUP_OFFSITE)"
OFFSITE_CMD="$(envget BACKUP_OFFSITE_CMD)"

command -v age >/dev/null || die "age is not installed (apt install age)"
[[ "$RECIPIENT" == age1* ]] || die "BACKUP_AGE_RECIPIENT must be an age public key (age1...)"
[[ "$KEEP_DAILY" =~ ^[0-9]+$ && "$KEEP_MONTHLY" =~ ^[0-9]+$ ]] || die "BACKUP_KEEP_* must be numbers"
mkdir -p "$DIR/daily" "$DIR/monthly"
chmod 700 "$DIR"

stamp="$(date -u +%Y%m%d-%H%M%S)"
out="$DIR/daily/pahuna-$stamp.dump.age"
tmp="$out.partial"
trap 'rm -f "$tmp"' EXIT

# The dump never touches the disk unencrypted: pg_dump | age > file.
"${COMPOSE[@]}" exec -T db pg_dump -U postgres -d pahuna -Fc --no-password | age -r "$RECIPIENT" -o "$tmp"
size="$(stat -c %s "$tmp")"
(( size > 10240 )) || die "backup is only $size bytes; something is wrong"
mv "$tmp" "$out"
sha="$(sha256sum "$out" | cut -d' ' -f1)"
printf '%s  %s\n' "$sha" "$(basename "$out")" >> "$DIR/SHA256SUMS"

# The first backup of a month is also kept as that month's copy.
month="$DIR/monthly/pahuna-$(date -u +%Y%m).dump.age"
[ -e "$month" ] || cp "$out" "$month"

# Retention: newest N of each kind (names sort by date).
prune() {
  local dir="$1" keep="$2"
  ls -1 "$dir"/pahuna-*.dump.age 2>/dev/null | sort -r | tail -n +"$((keep + 1))" | while read -r old; do rm -f -- "$old"; done
}
prune "$DIR/daily" "$KEEP_DAILY"
prune "$DIR/monthly" "$KEEP_MONTHLY"

# Off-site copy (another provider / region). The file is already encrypted.
where="LOCAL ONLY: no off-site copy configured (set BACKUP_OFFSITE; one physical server is not a backup)"
if [ -n "$OFFSITE_CMD" ]; then
  bash -c "$OFFSITE_CMD \"\$1\"" _ "$out" || die "off-site copy failed: $OFFSITE_CMD"
  where="off-site (command)"
elif [ -n "$OFFSITE" ]; then
  command -v rclone >/dev/null || die "BACKUP_OFFSITE is set but rclone is not installed"
  # rclone skips files already there; old copies off-site expire by the bucket's own lifecycle rule (docs/deploy.md).
  rclone copy "$out" "$OFFSITE/daily/" && rclone copy "$DIR/monthly" "$OFFSITE/monthly/" \
    || die "off-site copy to $OFFSITE failed"
  where="off-site ($OFFSITE)"
fi

log "backup ok: $(basename "$out") $((size / 1024)) KB sha256=$sha, $where"
