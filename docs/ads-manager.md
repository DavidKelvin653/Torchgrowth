# Ads Manager

Page `/promote` (menu: Ads Manager), service `src/ads`, migration 072, worker `ads_tick` (every minute). The address says "promote" because ad blockers stop anything named "ads". `/budget` is the Budget Planner.

**Status: built and tested against a simulated Marketing API only. No real ad was ever created.** Facts about Meta come from its documentation, read on 2 January 2027 (version 27.0).

## What it does

- **Create**: product (or a published Facebook post), total, days. Torch fills in two ads from the saved facts with pictures, goal, people and stop rules. This asks no model. "Write new texts" does, and is saved only by a person.
- **Three ways to run**: Torch places it on Facebook and Instagram (`meta`); a person places it anywhere and types in the numbers (`manual`); practice for developers (`practice`, needs `ALLOW_MOCK_PROVIDER`, refused in production, invented numbers in no total).
- **Tabs**: Overview, Campaigns, Ad sets, Ads, Audiences, Reports, Settings. Export writes a CSV. ROAS counts only sales recorded through the tracked link of the ad.
- **AI Growth Engine** (owner's switch): when nothing waits or runs, it prepares the next draft once a day. It never approves.

## Money

1. The server needs `ALLOW_LIVE_ADS=true`. It is false. Without it nothing real starts, resumes or gets more money. Pausing always works.
2. The owner says yes to one exact version: account, Page, texts, pictures, people, days, currency and total (`hash.ts`). Any change takes the yes back. It is checked again just before the start.
3. The platform holds the total itself: a lifetime budget with an end date on the campaign.
4. Everything is created paused. Switching the campaign on is the last step, with the row locked, so a pause at the same moment wins.
5. Each object is written down before the request. After a cut-off answer Torch looks for it by its name and never creates it twice.
6. More money or days is a new yes to both numbers.

Torch may only ever spend less by itself: no result after 30% of the total, one result dearer than allowed, total spent, or one ad twice as dear as the best (`judge` in `rules.ts`). A pause that Meta has not confirmed is asked again every minute and shown. The emergency stop pauses everything.

Ads about homes, jobs and money must be declared and may not choose by age or gender. Politics and gambling are refused. A price in a text that differs from the saved price stops the yes.

## Who may do what

Editors prepare, pause and type numbers. Only the owner approves, resumes, ends, raises and changes stop rules. Agents have `ads_overview`, `ads_prepare` (draft only) and `ads_pause`; there is no tool that approves, starts or raises, and there must never be one.

## To go live

1. Meta app with a second Login for Business configuration asking for `ads_management` and `ads_read`; App Review for both. Set `META_ADS_CONFIG_ID`, `META_ADS_REDIRECT_URI` (`https://<host>/api/connections/meta_ads/callback`).
2. Connect the advertising account (with a way to pay) and the Page. WhatsApp ads need the number linked to the Page.
3. The owner explicitly allows `ALLOW_LIVE_ADS=true`.
4. First campaign: smallest total, one day. Check in Meta: total, end date, text; then pause from Torch and check that it stopped. Confirm the names of results in `platform.ts` (`ACTION`), which no real account has confirmed.

Not built: creating ads on Google, TikTok, LinkedIn or X; video ads; custom and lookalike audiences; Meta pixel.

Undo: switch `ALLOW_LIVE_ADS` off, pause campaigns, then the `DROP TABLE` line at the top of migration 072.

## The growth menu

`GROWTH_MENU` in `src/lib/nav-map.ts`: the side menu of Growth Studio, and a second list under the five areas when studios are off. On a phone it opens from the menu button. Its entries are names for existing pages, never new rights.
