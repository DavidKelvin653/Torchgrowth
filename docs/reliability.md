# Backups, alerts and the status page

Everything here is about the installation, so only its owner sees it: Settings > **Backups and alerts** (`/settings/health`). The status page `/status` is open to everyone.

## Backups (`src/ops/backup.ts`, migration `058_reliability.sql`)
- **When:** `backup_tick` runs every half hour and makes one backup a night (01:00 to 05:00 UTC). After a failure it tries again after an hour, at most three times a day. "Make a backup now" starts one by hand. In development only the button works.
- **What:** the whole database at one moment, and every file under `ASSET_ROOT` (photos, videos, files from chats). One file, `torch-backup-<time>-<id>.tar.enc`, AES-256-CBC with PBKDF2, the same as `openssl enc -aes-256-cbc -pbkdf2 -iter 200000`. It opens without Torch.
- **"Opens again":** the finished file was read back, unlocked with the recovery key and had the same checksum.
- **"Tested":** also put into an empty test database (`torch_backup_check_…`, removed afterwards) and every table had the same rows with the same content. Up to 1 GB every time, above that once a week. It needs a database account that may create databases; otherwise the page says that this was not tried.
- **Kept:** 7 on the server (`ASSET_ROOT/.backups`), or 2 there and 14 in outside storage. Old ones give way when the disk is nearly full; one always stays. A backup never uses the last 200 MB.
- **Recovery key:** made by itself, encrypted in the database, shown only after the password. **It must also be kept outside Torch**: without it nobody can open a backup once the server is lost. `TOKEN_ENCRYPTION_KEY` is not in the backup either. Without it, connected accounts and saved keys must be entered again, and new backups cannot start until the row `backup` in `system_settings` is removed.
- **Backups on the same server do not survive the loss of that server.** The page says so until there is outside storage. Any S3-compatible storage works (R2, B2, Amazon); the owner's account, the owner's cost. A copy counts only when the storage confirms its size. Limit 5 GB.
- **Two disks:** the website and the worker must share `ASSET_ROOT`. Some hosts, Railway among them, attach a volume to one service only. Torch notices (`src/ops/storage.ts`), alerts the owner, and then the website makes the backups because the uploads are there. Files that only the worker has are then counted as missing. The cure is one service that runs both, or shared storage.

## Putting a backup back
`DATABASE_URL=<empty database> ASSET_ROOT=<folder> BACKUP_PASSPHRASE=<recovery key> scripts/restore.sh <file>`. It refuses a database that is not empty. The PostgreSQL programs may be newer than the database, not older. In the restored copy sending is stopped and backups are paused, so a test copy cannot write to customers or replace the real copies. When it is the real Torch: resume sending on the dashboard and tap "This is my real Torch. Start backups".

## Alerts (`src/ops/alerts.ts`, `errors.ts`, `push.ts`)
- One notice when something starts, one when it is over, and again after a day (a week for slow matters) while it goes on. In Torch, and on every phone where the owner turned alerts on (Web Push, free, no outside account).
- Told: backup failed, older than two days, not copied away, files missing, key not saved; worker quiet for 5 minutes (the website watches it); Torch not opening, work more than 15 minutes late, storage not writable (after two bad checks); each new kind of error. A background job that will be tried again is told after its third failure.
- Notices are read by the owner's team, so they hold no details of the server. Problems are kept without names, numbers, addresses or links (`scrub`), at most 2,000 kinds, 60 days.
- Phones: only the push services of the browsers can be called. The message is encrypted for the phone. Not tried on a real phone yet.

**What cannot alert:** if the whole server or database is gone, nothing here runs. A free outside monitor on `/api/health/monitor` (200 works, 503 problem) covers that; the owner has to set it up.

## Status page
Three parts, checked every 5 minutes. The percentages are of all checks that should have happened: time in which nobody checked counts as a problem. It names no business. Notices are written by the owner. On a customer's own domain it does not exist.
