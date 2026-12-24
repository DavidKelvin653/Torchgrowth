# Releasing `dream-engine` to production

**A push to `main` deploys to Railway by itself**, within seconds, to the `web` and `worker` services. Treat merging as deploying.

## 1. Backup (must pass before merging)
`scripts/verify-backup.sh` backs up a database read-only, restores it, compares every table's content, runs the new migrations on the restored copy, and checks that no existing row changed. `.github/workflows/production-backup.yml` runs it against production. It has been rehearsed locally on data made by the version now on `main`; the GitHub job itself has not run yet.

The owner sets up, once, on GitHub:
1. Settings > General > Change visibility > **Private**. The job refuses to run in a public repository.
2. Settings > Secrets and variables > Actions, add:
   - `PRODUCTION_DATABASE_URL`: in Railway, the Postgres service's **public** connection address (`DATABASE_PUBLIC_URL`).
   - `BACKUP_PASSPHRASE`: at least 24 characters. Keep it in a password manager; without it the backup cannot be opened.
3. Push the branch: `git push origin dream-engine:production-backup`.

The run must end with `BACKUP VERIFIED`. The encrypted backup is kept with the run for 30 days. Afterwards, delete the `PRODUCTION_DATABASE_URL` secret.
Not included: uploaded files on the Railway volume. These migrations do not touch them.

## 2. Settings to check in Railway before merging
- `APP_BASE_URL` is exactly the address people use. **From this release, Torch answers only at that hostname, at the hostnames in the `*_REDIRECT_URI` settings, and at `APP_EXTRA_HOSTS`.** With a wrong value, the sign-in page shows "Website unavailable".
- The web service's health check path, if set, is `/api/health/live` or `/api/health/ready`. Railway calls it by its own hostname, so other paths now fail.
- Migrations run on deploy (`pnpm db:migrate`, as a pre-deploy step or in the start command).
- `ALLOW_LIVE_PUBLISH=false`.

## 3. The migrations
| File | Effect on existing data |
|---|---|
| 025 | New tables only |
| 026 | New tables. Widens two role rules (existing rows can only be `owner`, still valid). New optional columns, or columns with a default |
| 027 | New tables, and columns on `site_pages` (created in 025, so empty in production) |
| 028 | New table only |

Nothing is deleted or rewritten. Each runs in its own transaction under a lock, so a failure leaves the previous state.

## 4. If something goes wrong
1. **Code only (first choice):** in Railway, open the last good deployment of `web` and `worker` and choose Redeploy/Rollback. The previous version works on the new database: its full test suite (360 tests) passes on it. Then `git revert -m 1 <merge commit>` on `main`, so the next push does not bring the problem back.
2. **Database (last resort; loses everything since the backup):** stop `web` and `worker`, restore into a **new** database, point `DATABASE_URL` at it, start the previous version. Keep the old database.
   ```
   openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -in production.dump.enc -out production.dump
   pg_restore --no-owner --no-privileges --exit-on-error --single-transaction -d "$NEW_DATABASE_URL" production.dump
   ```
   Keep `TOKEN_ENCRYPTION_KEY` the same, or the connected accounts must be connected again.

Members invited after the release (roles manager, editor, viewer) are not limited by role in the previous version. After a code rollback, remove them until the new version is back.

## 5. After deploying
`/api/health/ready` is ok; `schema_migrations` ends with `028_domains.sql`; sign in; each connection still shows as connected; the worker shows online; an unknown hostname shows "Website unavailable".
