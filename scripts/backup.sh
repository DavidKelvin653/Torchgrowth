#!/usr/bin/env bash
# Encrypted backup of the database and private assets, by hand. Torch makes one itself every night (src/ops/backup.ts).
# Requires: DATABASE_URL, ASSET_ROOT, BACKUP_PASSPHRASE (kept by the owner, NOT in this backup).
# The token encryption key is deliberately NOT included: store it separately (password manager / secrets manager).
set -euo pipefail
: "${DATABASE_URL:?}" "${ASSET_ROOT:?}" "${BACKUP_PASSPHRASE:?set BACKUP_PASSPHRASE (owner-held)}"
OUT_DIR="${1:-./backups}"
mkdir -p "$OUT_DIR"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
pg_dump --format=custom --no-owner --no-privileges "$DATABASE_URL" > "$WORK/db.dump"
tar -C "$ASSET_ROOT" --exclude="./.*" -cf "$WORK/assets.tar" .
tar -C "$WORK" -cf "$WORK/bundle.tar" db.dump assets.tar
openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass env:BACKUP_PASSPHRASE -in "$WORK/bundle.tar" -out "$OUT_DIR/torch-backup-$STAMP.tar.enc"
sha256sum "$OUT_DIR/torch-backup-$STAMP.tar.enc" > "$OUT_DIR/torch-backup-$STAMP.tar.enc.sha256"
echo "Backup written: $OUT_DIR/torch-backup-$STAMP.tar.enc"
