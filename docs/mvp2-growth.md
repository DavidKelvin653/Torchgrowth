# MVP 2: tracking bots, intelligence, conversions and boosting

All bots run inside the existing Graphile Worker (cron `bot_dispatch` every 5 minutes) and PostgreSQL. No extra servers. Each bot has: enable/disable, interval, daily run limit, persistent state, a run log (`bot_runs`), findings (`bot_findings`, de-duplicated), exponential back-off on failure (5 min × 2ⁿ, max 6 h) with an in-app alert after 3 consecutive failures, and an availability state (ready / needs connection / permission restricted / unavailable). All bots are **off by default**; turn them on in *Tracking Bots*. All are read-only except Strategy (creates drafts that wait for approval) and Guardian (pauses a campaign after 3 consecutive failed/re-auth posts).

| Bot | Data source | Notes |
|---|---|---|
| Performance | stored post metrics | best/worst posts, drops |
| Trends | YouTube `videos.list chart=mostPopular` | 1 quota unit per run |
| Competitor | YouTube public channel data for channels you add | LinkedIn/Instagram expose no competitor data for this use; nothing is scraped |
| Conversion | first-party `/r/{code}` clicks + conversions | no IP addresses stored |
| Advertising | Google Ads read-only reporting | needs a Google Ads connection |
| GitHub | GitHub public advisories + releases for this app's dependencies | optional `GITHUB_TOKEN` |
| Opportunity | your own metrics and findings | |
| Feedback | comments on your YouTube videos and Instagram posts | never replies |
| Strategy | performance + opportunities | creates at most N drafts awaiting your approval; never schedules |
| Guardian | publishing health, quotas, token expiry | can pause a campaign |

**Conversions:** create tracked links in *Conversion Analytics*; record sales manually or via `POST /api/webhooks/conversions` signed with `CONVERSION_WEBHOOK_SECRET` (`X-Torch-Signature: sha256=<hex HMAC of the raw body>`).

**Budget Planner (`/budget`, earlier Boost Centre):** budget plans, CPA and ROAS from owner-entered or Google Ads results, audience analysis (YouTube Analytics), and promotion previews. Torch never starts or changes paid campaigns; you create and fund them in the ad platform yourself. Creating and stopping ads: `docs/ads-manager.md`.

**Meta (Facebook/Instagram) ads:** built in the Ads Manager, tested only against a simulated API, and locked by `ALLOW_LIVE_ADS`. See `docs/ads-manager.md`.

**Daily Growth Reports:** generated at 04:41 UTC per workspace from real stored data, or on demand.
