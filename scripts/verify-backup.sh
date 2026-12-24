#!/usr/bin/env bash
# Backs up a database (read only), proves the backup by restoring it, then upgrades the restored COPY with the migrations
# in this folder and proves that no existing row changed. Never writes to SOURCE_URL. Prints no data, only totals.
#   SOURCE_URL   database to back up
#   SCRATCH_URL  an EMPTY database that may be overwritten; its name must contain "restore_check"
#   OUT          file for the backup
set -euo pipefail
: "${SOURCE_URL:?}" "${SCRATCH_URL:?}" "${OUT:?}"
[[ "$SCRATCH_URL" != "$SOURCE_URL" && "${SCRATCH_URL%%\?*}" == */*restore_check* ]] || { echo "Refusing: the scratch database name must contain restore_check"; exit 1; }
src() { PGOPTIONS="-c default_transaction_read_only=on" psql "$SOURCE_URL" -XAtq -v ON_ERROR_STOP=1 "$@"; }
dst() { psql "$SCRATCH_URL" -XAtq -v ON_ERROR_STOP=1 "$@"; }
[[ "$(dst -c "select count(*) from information_schema.tables where table_schema='public'")" == 0 ]] || { echo "Refusing: the scratch database is not empty"; exit 1; }
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT; umask 077

# One fingerprint per table over the columns that exist now, independent of row order.
fingerprint() { # $1 = src|dst, $2 = column list file
  while IFS='|' read -r t cols; do echo "select '$t', count(*), coalesce(sum(('x'||substr(md5(row($cols)::text),1,15))::bit(60)::bigint)::text,'0') from public.\"$t\";"; done < "$2" > "$work/q.sql"
  # A single snapshot, so tables agree with each other.
  { echo "begin isolation level repeatable read read only;"; [[ -n "${SNAP:-}" && $1 == src ]] && echo "set transaction snapshot '$SNAP';"; cat "$work/q.sql"; echo "commit;"; } | "$1"
}
src -c "select c.relname || '|' || string_agg(quote_ident(a.attname), ',' order by a.attnum) from pg_class c join pg_attribute a on a.attrelid=c.oid and a.attnum>0 and not a.attisdropped where c.relnamespace='public'::regnamespace and c.relkind='r' and c.relname<>'schema_migrations' group by c.relname order by c.relname" | sed 's/^\([^|]*\)|/\1|/' > "$work/cols" || exit 1

# Hold one snapshot open, so the dump and the fingerprint describe the same moment while the app keeps running.
mkfifo "$work/in"; PGOPTIONS="-c default_transaction_read_only=on" psql "$SOURCE_URL" -XAtq < "$work/in" > "$work/snap" & holder=$!
exec 9> "$work/in"; echo "begin isolation level repeatable read read only; select pg_export_snapshot();" >&9
for _ in $(seq 50); do [[ -s "$work/snap" ]] && break; sleep 0.2; done; SNAP=$(head -1 "$work/snap"); [[ -n "$SNAP" ]] || { echo "Could not take a snapshot"; exit 1; }
pg_dump "$SOURCE_URL" --format=custom --no-owner --no-privileges --snapshot="$SNAP" --file="$OUT"
fingerprint src "$work/cols" > "$work/before"
echo "commit; \q" >&9; exec 9>&-; wait $holder || true
[[ -s "$work/before" && "$(wc -l < "$work/before")" == "$(wc -l < "$work/cols")" ]] || { echo "FAILED: not every table could be read"; exit 1; }
echo "1. Backup made: $(stat -c %s "$OUT") bytes, $(wc -l < "$work/before") tables, $(awk -F'|' '{n+=$2} END{print n}' "$work/before") rows"

pg_restore --dbname="$SCRATCH_URL" --no-owner --no-privileges --exit-on-error --single-transaction "$OUT"
fingerprint dst "$work/cols" > "$work/restored"
cmp -s "$work/before" "$work/restored" || { echo "FAILED: the restored copy differs from the original in: $(diff "$work/before" "$work/restored" | grep '^<' | cut -d'|' -f1 | tr -d '< ' | tr '\n' ' ')"; exit 1; }
echo "2. Restore verified: every table has the same rows and the same content"

# The app's settings must be present to start; these are throwaway values and the migrations do not use them.
upgrade() { DATABASE_URL="$SCRATCH_URL" SESSION_SECRET=$(openssl rand -base64 48) TOKEN_ENCRYPTION_KEY=$(openssl rand -base64 32) node --import tsx src/scripts/migrate.ts; }
upgrade > "$work/migrate" || { echo "FAILED: the migrations did not run on the copy"; exit 1; }
done_n=$(dst -c "select count(*) from schema_migrations"); want_n=$(ls migrations/*.sql | wc -l)
[[ "$done_n" == "$want_n" ]] || { echo "FAILED: $done_n of $want_n migrations are applied on the copy"; exit 1; }
echo "3. $(cat "$work/migrate")"
fingerprint dst "$work/cols" > "$work/after"
cmp -s "$work/before" "$work/after" || { echo "FAILED: the migrations changed existing rows in: $(diff "$work/before" "$work/after" | grep '^<' | cut -d'|' -f1 | tr -d '< ' | tr '\n' ' ')"; exit 1; }
echo "4. Migrations verified on the copy: all existing rows and columns are unchanged"
upgrade > "$work/again" && grep -qx "Database schema up to date" "$work/again" || { echo "FAILED: running the migrations again was not a clean no-op"; exit 1; }
echo "5. Running the migrations again changes nothing"
echo "BACKUP VERIFIED"
