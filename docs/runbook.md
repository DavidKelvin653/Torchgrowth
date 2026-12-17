# Operations runbook

## Scheduled worker jobs
| Job | When | What |
|---|---|---|
| `planner_tick` | every minute | materialize campaign slots, prepare content ~36h ahead, mark missed slots |
| `maintenance` | every minute | move interrupted sends to "Check LinkedIn" (never resent) |
| `collect_metrics` | hourly | LinkedIn post analytics snapshots (only for accounts granted `r_member_postAnalytics`) |
| `daily_ops` | 05:23 UTC | token health checks, expiry warnings (7 days / 1 day), cleanup of expired sessions, rate-limit windows, OAuth states and temp renders |

Failed background jobs appear on the dashboard with their error. The worker exits after ~2.5 minutes without database access so Docker restarts it; queued jobs survive restarts.

## Daily
Dashboard → Bot status shows the worker heartbeat (every 30 s; offline after 2 min), queue lag, next run and problems. `GET /api/health/ready` is for external uptime monitors.

## Expired / revoked LinkedIn token
Symptoms: account shows **Reconnect required**; posts show `REAUTH_REQUIRED`. Fix: Connected Accounts → **Reconnect** and sign in as the **same** person. If LinkedIn returns a different account, the original binding is kept, campaigns are paused and the UI says so. Then re-schedule affected posts (their schedule may have passed: anything older than the 60-minute grace window becomes `MISSED` and is never back-filled).
LinkedIn member tokens typically last ~60 days; the account card shows the exact expiry date and turns amber in the last 7 days.

## Unknown delivery ("Check LinkedIn" / NEEDS_RECONCILIATION)
Cause: timeout or 5xx after the request may have reached LinkedIn, or the worker died mid-send. Nothing is resent automatically.
1. Open the post in Torch Growth and note its text.
2. On LinkedIn (as the bound profile) check **Me → Posts & activity**.
3. Found it: **Record as published** (paste the link if you like). Not found: tick the duplicate-risk box and **Resend once**.

## Emergency stop
Dashboard → **Emergency stop** holds every future send across all workspaces immediately. A request already in flight cannot be recalled; the UI tells you whether one was in progress. Resume from the same place.

## Missed schedules
If the worker was down, overdue posts older than `SCHEDULE_GRACE_MINUTES` (default 60) are marked `MISSED` with a notification. They are never caught up automatically, to avoid a burst of posts.

## Backup and restore
- Backup: `BACKUP_PASSPHRASE=… DATABASE_URL=… ASSET_ROOT=… scripts/backup.sh ./backups` writes an AES-256 encrypted bundle (pg_dump + assets) and a SHA-256 checksum. Copy backups off the server. The passphrase and `TOKEN_ENCRYPTION_KEY` are **not** in the backup: keep them in your password manager.
- Restore (into an EMPTY database): `scripts/restore.sh <file>.tar.enc`. The restored instance has publishing **stopped** until you resume it, so a restore or test copy can never post.
- Tested 14 Dec 2026: restore into an isolated DB reproduced all posts, campaigns, occurrences and asset files; refused a non-empty target and a wrong passphrase.

## Key rotation
1. Move the current key to `TOKEN_ENCRYPTION_KEY_V<old version>`.
2. Set a new `TOKEN_ENCRYPTION_KEY` and increment `TOKEN_KEY_VERSION`. Restart.
3. New tokens use the new key; old ones still decrypt. Reconnecting an account re-encrypts it. Remove the old key once all connections have been reconnected.

## Metricool cutover (owner-directed only)
Torch Growth never touches Metricool. Before enabling a Torch campaign for an account, pause the matching Metricool schedule yourself so the same content is not posted twice. Run in parallel only on different days or content.

## Tracking bots (MVP 2)
- Enable, pause or run bots in *Tracking Bots*. Each run is logged (`bot_runs`); three consecutive failures raise an in-app alert, and the bot backs off up to 6 hours.
- `SELECT bot, last_status, last_summary, consecutive_failures, backoff_until FROM bots WHERE workspace_id='…';` shows health.
- API quota use per connection: `SELECT * FROM api_quota_usage ORDER BY day DESC;` (YouTube resets at midnight Pacific Time).
- Instagram tokens refresh automatically within 7 days of expiry; YouTube/Google tokens hourly. A failed refresh after expiry marks the account *Reconnect required*.
