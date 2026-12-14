#!/usr/bin/env bash
# Restores an encrypted backup into an EMPTY database and asset directory.
# Publishing is forced OFF (global emergency stop) in the restored database so a restore can never
# start sending; turn it back on in the dashboard only after verifying the restore.
# Usage: DATABASE_URL=... ASSET_ROOT=... BACKUP_PASSPHRASE=... scripts/restore.sh backup.tar.enc
set -euo pipefail
: "${DATABASE_URL:?}" "${ASSET_ROOT:?}" "${BACKUP_PASSPHRASE:?}"
FILE="${1:?backup file}"
if [ -f "$FILE.sha256" ]; then (cd "$(dirname "$FILE")" && sha256sum -c "$(basename "$FILE").sha256"); fi
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_PASSPHRASE -in "$FILE" -out "$WORK/bundle.tar"
tar -C "$WORK" -xf "$WORK/bundle.tar"
if [ "$(psql "$DATABASE_URL" -tAc "select count(*) from information_schema.tables where table_schema='public'")" != "0" ]; then
  echo "Refusing to restore into a non-empty database" >&2; exit 1
fi
pg_restore --no-owner --no-privileges --exit-on-error -d "$DATABASE_URL" "$WORK/db.dump"
mkdir -p "$ASSET_ROOT"
tar -C "$ASSET_ROOT" -xf "$WORK/assets.tar"
psql "$DATABASE_URL" -qc "UPDATE system_settings SET value='{\"stopped\": true, \"reason\": \"restored backup\"}' WHERE key='global_stop'"
echo "Restore complete. Publishing is STOPPED in the restored instance until you resume it."
