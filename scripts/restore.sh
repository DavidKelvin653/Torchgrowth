#!/usr/bin/env bash
# Restores an encrypted backup, made by Torch itself or by scripts/backup.sh, into an EMPTY database and asset directory.
# BACKUP_PASSPHRASE is the recovery key from Settings, Backups and alerts (or the passphrase you gave backup.sh).
# Publishing is forced OFF (global emergency stop) and backups are paused in the restored database, so a restore can never
# start sending or replace the copies in outside storage; turn both back on in the dashboard only after verifying the restore.
# Usage: DATABASE_URL=... ASSET_ROOT=... BACKUP_PASSPHRASE=... scripts/restore.sh backup.tar.enc
set -euo pipefail
: "${DATABASE_URL:?}" "${ASSET_ROOT:?}" "${BACKUP_PASSPHRASE:?}"
FILE="${1:?backup file}"
if [ -f "$FILE.sha256" ]; then (cd "$(dirname "$FILE")" && sha256sum -c "$(basename "$FILE").sha256"); fi
WORK="$(mktemp -d)"; umask 077
trap 'rm -rf "$WORK"' EXIT
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_PASSPHRASE -in "$FILE" -out "$WORK/bundle.tar"
tar -C "$WORK" -xf "$WORK/bundle.tar"
if [ "$(psql "$DATABASE_URL" -tAc "select count(*) from information_schema.tables where table_schema='public'")" != "0" ]; then
  echo "Refusing to restore into a non-empty database" >&2; exit 1
fi
# As SQL, because a newer pg_restore sets transaction_timeout, which a database before version 17 refuses.
pg_restore --no-owner --no-privileges -f - "$WORK/db.dump" | sed '1,60{/^SET transaction_timeout = 0;$/d}' | psql "$DATABASE_URL" -Xq -v ON_ERROR_STOP=1 -o /dev/null
mkdir -p "$ASSET_ROOT"
if [ -f "$WORK/assets.tar" ]; then tar -C "$ASSET_ROOT" -xf "$WORK/assets.tar"; elif [ -d "$WORK/files" ]; then cp -a "$WORK/files/." "$ASSET_ROOT/"; fi
psql "$DATABASE_URL" -q -v ON_ERROR_STOP=1 <<'SQL'
INSERT INTO system_settings(key, value) VALUES ('global_stop', '{"stopped": true, "reason": "restored backup"}') ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value;
UPDATE system_settings SET value = value || '{"paused": true}' WHERE key='backup';
DO $$ BEGIN IF to_regclass('public.backups') IS NOT NULL THEN UPDATE backups SET here=false; UPDATE backups SET status='failed', finished_at=now(), problem='This is the backup that was put back' WHERE status='running'; END IF; END $$;
SQL
echo "Restore complete. Publishing is STOPPED in the restored instance until you resume it."
