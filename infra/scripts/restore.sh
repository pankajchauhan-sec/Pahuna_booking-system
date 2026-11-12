#!/usr/bin/env bash
# Restores an encrypted backup made by backup.sh, and checks it.
#
#   infra/scripts/restore.sh <file.dump.age> --identity <age private key file> [--keep]
#       Restore drill (monthly, and before launch): restores into a NEW scratch database on the same server,
#       checks every hotel's audit hash chain, prints counts, then drops the scratch database (--keep leaves it).
#       The live database is not touched.
#
#   infra/scripts/restore.sh <file.dump.age> --identity <key> --into-live
#       Disaster recovery. Restores into a scratch database and checks it first; only if every chain is intact, and
#       after you type RESTORE LIVE, it stops api1/api2, renames the live database to pahuna_before_<time> (kept,
#       nothing is dropped), renames the restored one to pahuna, runs the migrate job and starts the API again.
#
# The private key never lives on the server: copy it in for the restore (e.g. a USB stick or scp to /dev/shm) and
# remove it afterwards.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

file="" identity="" keep=0 live=0
while [ $# -gt 0 ]; do
  case "$1" in
    --identity) identity="${2:-}"; shift 2 ;;
    --keep) keep=1; shift ;;
    --into-live) live=1; shift ;;
    -h|--help) sed -n '2,17p' "$0"; exit 0 ;;
    *) [ -z "$file" ] || die "one backup file only"; file="$1"; shift ;;
  esac
done
[ -r "$file" ] || die "usage: restore.sh <file.dump.age> --identity <key file> [--keep | --into-live]"
[ -r "$identity" ] || die "--identity <age private key file> is required"
command -v age >/dev/null || die "age is not installed (apt install age)"

psql_db() { "${COMPOSE[@]}" exec -T db psql -U postgres -v ON_ERROR_STOP=1 -X -q -t -A -d "$1" -c "$2"; }

scratch="pahuna_restore_$(date -u +%Y%m%d%H%M%S)"
log "restoring $(basename "$file") into scratch database $scratch"
psql_db postgres "CREATE DATABASE $scratch"
# The app role is cluster-wide; on a brand-new server it doesn't exist yet. The migrate job sets its password later.
psql_db postgres "DO \$\$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'pahuna_app') THEN
  CREATE ROLE pahuna_app LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE; END IF; END \$\$"

cleanup() { if [ "$keep" = 0 ] && [ "$live" = 0 ]; then psql_db postgres "DROP DATABASE IF EXISTS $scratch" >/dev/null || true; fi; }
trap cleanup EXIT

age -d -i "$identity" "$file" | "${COMPOSE[@]}" exec -T db pg_restore -U postgres -d "$scratch" --exit-on-error --no-password

# Checks: every hotel's audit log hash chain (NULL = intact), and a few counts to eyeball.
broken="$(psql_db "$scratch" "SELECT count(*) FROM property WHERE verify_audit_chain(id) IS NOT NULL")"
props="$(psql_db "$scratch" "SELECT count(*) FROM property")"
invoices="$(psql_db "$scratch" "SELECT count(*) FROM document")"
migr="$(psql_db "$scratch" "SELECT max(name) FROM schema_migration")"
log "restored: $props properties, $invoices invoices and credit notes, latest migration $migr, audit chains broken: $broken"
[ "$broken" = 0 ] || { psql_db "$scratch" "SELECT slug, verify_audit_chain(id) FROM property WHERE verify_audit_chain(id) IS NOT NULL"; die "audit chain check failed; not using this backup"; }

if [ "$live" = 0 ]; then
  [ "$keep" = 1 ] && log "kept scratch database $scratch (drop it yourself when done)" || log "restore drill passed; scratch database dropped"
  exit 0
fi

[ -t 0 ] || die "--into-live needs a person at the keyboard"
printf 'This replaces the LIVE database with %s.\nThe current one is kept as pahuna_before_*. Type RESTORE LIVE to go on: ' "$(basename "$file")"
read -r answer
[ "$answer" = "RESTORE LIVE" ] || { live=0; die "not confirmed; nothing changed (scratch database dropped)"; }

before="pahuna_before_$(date -u +%Y%m%d%H%M%S)"
log "stopping api1 and api2"
"${COMPOSE[@]}" stop api1 api2
psql_db postgres "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = 'pahuna' AND pid <> pg_backend_pid()" >/dev/null
psql_db postgres "ALTER DATABASE pahuna RENAME TO $before"
psql_db postgres "ALTER DATABASE $scratch RENAME TO pahuna"
log "live database replaced; the old one is kept as $before"
"${COMPOSE[@]}" run --rm migrate
"${COMPOSE[@]}" start api1 api2
wait_healthy api1; wait_healthy api2
log "restore into live done. Check a hotel, then drop $before when sure (DROP DATABASE $before)."
