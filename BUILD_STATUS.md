# Build status

Last updated: 17 Dec 2026 (session 8: MVP 4 Phases A–D, Facebook Pages + TikTok, Intelligence Gateway, strict AI budget enforcement, multi-brand; details in DEVELOPMENT_HANDOFF.md). Tag `v0.1.0-mvp` marks the session-1 verified MVP; work after it is on `main`. Everything below was actually run in the build environment unless marked otherwise.

```text
Milestone: P1 release candidate (local, mock-verified). P0 live slice: BLOCKED (LinkedIn app credentials + owner approval needed)
Branch business-builder, meeting reminders, looked-at skills on career links, hours and expenses of a listening mission (2 Jan 2027): unit and integration 1204 PASS in one full run, browser 65 PASS in one full run, lint, types and build PASS; calendar file not tried on a real phone; KI-1, KI-2 and KI-3 open; Yes tests NOT PASSED
Branch business-builder, member network: groups, meetings and skills looked at by members (2 Jan 2027): unit and integration 1199 PASS in one full run, browser 65 PASS in one full run (T78 new), lint, types and build PASS; all closed until the owner opens them; no real members; KI-1, KI-2 and KI-3 open; Yes tests NOT PASSED
Branch business-builder, comparisons and weekly summary in Listening, weekly review in the guided path, complaints and partners passed on from shared missions (2 Jan 2027): unit and integration 1189 PASS in one full run, lint, types and build PASS; browser: the 3 tests of these pages (T70, T71, T76) PASS here, the full browser run is the one on GitHub for this commit; fixed rules, no model; visitors made up by the tests; KI-1, KI-2 and KI-3 open; Yes tests NOT PASSED
Branch business-builder, Listening: measured results with consent (T09) and creators handed to Partnerships (T07) (2 Jan 2027): unit and integration 1179 PASS in one full run, browser 64 PASS in one full run, lint, types and build PASS; events made up by the tests, no real website connected; KI-1, KI-2 and KI-3 open; Yes tests NOT PASSED
Branch business-builder, Ads Manager and the growth menu of the design (2 Jan 2027): unit and integration 1172 PASS (1169 in the full run, 3 lists of known things updated and their files run again), browser 64 PASS (62 in the full run, 2 checks of renamed texts updated and run again; T77 new), build PASS; tested against a simulated Meta only, no real ad was ever created, real ads locked by ALLOW_LIVE_ADS; KI-1, KI-2 and KI-3 open; Yes tests NOT PASSED
Branch business-builder, Listening, phase 1 of the Tracker workstream (2 Jan 2027): unit and integration 1142 PASS, browser 63 PASS (T76 new), build PASS; closed until the owner opens it; it posts nothing; no source or account connected; KI-1, KI-2 and KI-3 open; Yes tests NOT PASSED
Branch business-builder, member network and help elsewhere, slice 7 of docs/studios-spec.md (2 Jan 2027): unit and integration 1122 PASS, browser 62 PASS (T75 new), build PASS; both closed until the owner opens them; no partner connected; no real members; KI-1, KI-2 and KI-3 open; Yes tests NOT PASSED
Branch business-builder, the growth screens of the owner's pictures (2 Jan 2027): unit+integration 1252 PASS and 1 FAIL in the full run, the failure a real fault (the test copy of a backup could stay on the server while the database cleaned it up) that is repaired here with a new test, its file run again 13 of 13; browser 65 PASS and 1 FAIL in the full run, the new T81, whose test expected an empty amount where Torch suggests one; corrected and PASS alone; lint, types and build PASS; T76 no longer races its own save, which had failed once on GitHub; Meta's audience size and YouTube's figures simulated only; not tried on a real phone.
Branch business-builder, TorchRise conversation (2 Jan 2027): unit+integration 1238 PASS in one full run; its browser test T72 PASS alone; the full browser run is the one of the growth screens, in the next line.
Branch business-builder, widgets inside Torch and sharing from other apps, slice 6 of docs/studios-spec.md (1 Jan 2027): unit+integration 1109 PASS in one full run, E2E 61 PASS in one full run, lint, types and build PASS; the commit before it failed one TorchRise check on GitHub, a real fault that is repaired here; no home-screen widget or floating shortcut (they need a native app); not tried on a real phone; only with the studios switch; KI-1, KI-2 and KI-3 open; Yes tests NOT PASSED
Branch business-builder, careers, slice 5 of docs/studios-spec.md with the professional tools (1 Jan 2027): unit+integration 1099 PASS in one full run, E2E 60 PASS in one full run, lint, types and build PASS; pages of other sites and the AI coach's model were pretended; not tried with a real model, a real microphone or a real phone; coaching credits at 0; only with the studios switch; KI-1, KI-2 and KI-3 open; Yes tests NOT PASSED
Branch business-builder, TorchRise, slice 4 of docs/studios-spec.md: briefing with sources, fixed-rule conversation, ring, snooze, evening check-in, pause (1 Jan 2027): unit+integration 1066 of 1069 PASS in the full run, the 3 others (lists of known tables, endpoints and files) corrected and PASS when run again; E2E 58 of 59 PASS in the full run, the new T72 failed there because earlier tests had left waiting customers, corrected and PASS when run again alone; lint, types and build PASS; clock, message service, microphone and voice were pretended, NOT TRIED ON A REAL PHONE; only with the studios switch; KI-1, KI-2 and KI-3 open; Yes tests NOT PASSED
Branch business-builder, shared missions, slice 3 of docs/studios-spec.md: approved offer, consented leads once, holds, results with refunds and missing costs, restricted marketer (1 Jan 2027): unit+integration 1036 of 1039 PASS in the full run, the 3 others (lists and a help link) corrected and PASS when run again; E2E 58/58 PASS, lint, types and build PASS; posts only on the practice account, no real campaign tried; only with the studios switch; KI-1, KI-2 and KI-3 open; Yes tests NOT PASSED
Branch business-builder, guided start, slice 2 of docs/studios-spec.md: questions, directions, eight steps, launch calendar (1 Jan 2027): unit+integration 1028 tests PASS, E2E 57/57 PASS, lint, types and build PASS; no AI and no outside service used, not tried by a real beginner; off with the studios switch; KI-1, KI-2 and KI-3 open; Yes tests NOT PASSED
Branch business-builder, Growth Studio and Business Studio, slice 1 of docs/studios-spec.md (1 Jan 2027): unit+integration 1013 tests PASS, E2E 56/56 PASS, lint, types and build PASS; off until the installation's owner switches it on, menus only, not tried by a real person; KI-1, KI-2 and KI-3 open; Yes tests NOT PASSED
Branch business-builder, owner switch for birthday greetings (1 Jan 2027): unit+integration 1008 tests PASS (1007 in the full run, one list of files updated and that file run again), E2E 55/55 PASS, lint, types and build PASS; simulated email only, no greeting reached a real person; KI-1, KI-2 and KI-3 open; Yes tests NOT PASSED
Branch business-builder, birthdays and workflows on a date (1 Jan 2027): unit+integration 1002 tests PASS (1000 in the full run; then a planner change with two new tests, and the files that use the planner run again, all PASS), E2E 55/55 PASS, lint, types and build PASS; live on a free Gemini key: 2 of 4 plans complete, the two that were not are handled without AI since (`docs/live-ai-test.md`); simulated email only, no greeting reached a real person; GitHub first failed T20 (Boost Centre 3 px too wide at 320 px: heading with a long badge, and a link in the post preview); fixed, and T20 at 320 px now widens all text; the Start button of a lesson lost a tap made before the page was ready, fixed; E2E 55/55 again; GitHub then failed T20 again on Impact: a large sum in big type could not shrink. Large numbers now use `.figure` or `.tile-figure` (`src/app/globals.css`), and T20 at 320 px puts ₦88,888,888.50 in each of them and uses a wide font; T26 and T64 raced with the real worker and were made steady; E2E 55/55, then one spacing fix on the dashboard checked with T20 at 320 and 390 px; KI-1, KI-2 and KI-3 open; Yes tests NOT PASSED
Branch business-builder, AI costs, fitting tools, model fallback, honest plans, AI limits for one person (30 Dec 2026): unit+integration 986 tests PASS (985 in the full run; then one planner fix and one new test, and only the 11 files that touch the planner run again, all PASS), E2E 54/54 PASS after the fix, lint, types and build PASS; live on a free Gemini key with four made-up businesses: 208 customer questions, no invented price (`docs/live-ai-test.md`, `docs/ai-costs.md`); nothing sent, no real customer, fallback between two real providers and voice not tried; KI-1 and KI-2 still open; Yes tests NOT PASSED
Branch business-builder, first test with a REAL AI model, Google Gemini on a free key, and the faults it found (30 Dec 2026): unit+integration 964/964 PASS (963 in the full run; one spending-limit test assumed the old size per call, corrected and run again), E2E 53/53 PASS, lint, types and build PASS; made-up shop and customers, one run judged by hand, prices not checked on Google's own page, no other provider tried; `docs/live-ai-test.md`; KI-1 and KI-2 still open; Yes tests NOT PASSED
Branch business-builder, privacy pages, clean-up of old customer data and complete erasing (28 Dec 2026): unit+integration 959/959 PASS, E2E 53/53 PASS, lint, types and build PASS; test data only, texts are drafts and NOT reviewed by a lawyer; the first commit (d20ed8b) lacked the settings page because `.gitignore` hid every folder named data, found by GitHub and corrected in the next commit; KI-1 and KI-2 still open; Yes tests NOT PASSED
Branch business-builder, backups, alerts and the status page (28 Dec 2026): unit+integration 947/947 PASS (945 in the full run; two corrected and run again: the list of known endpoints, and one test that ran at its time limit), E2E 52/52 PASS, lint, types and build PASS; also run once in production mode here, with website and worker on separate disks; not run on Railway, outside storage tried only against a small stand-in, alerts not tried on a real phone; KI-1 and KI-2 still open; Yes tests NOT PASSED
Branch business-builder, guided lessons (28 Dec 2026): unit+integration 928/928 PASS, E2E 51/51 PASS, lint, types and build PASS; also fixed: Today became wider than the phone when a prepared message held a link (T20 failed on GitHub and here because of it, T64 now holds it); not tried by a real person or on a real phone; KI-1 and KI-2 still open; Yes tests NOT PASSED
Branch business-builder, help guide and support contact (27 Dec 2026): unit+integration 926/926 PASS, E2E 48/48 PASS, lint, types and build PASS; no real business has used it, no support number is entered yet; KI-1 and KI-2 still open; Yes tests NOT PASSED
Branch business-builder, bills, profit and the monthly report (27 Dec 2026): unit+integration 913/913 PASS, E2E 47/47 PASS, lint, types and build PASS; made-up figures only, not checked by an accountant and not tried with a real business; KI-1 and KI-2 still open; Yes tests NOT PASSED
Branch business-builder, payroll (27 Dec 2026): unit+integration 894/894 PASS, E2E 46/46 PASS (T59 again after a column was renamed), lint, types and build PASS; test data and simulated messages only, nobody was paid and no code can pay anyone; no tax rules, not reviewed by a payroll adviser; KI-1 and KI-2 still open; Yes tests NOT PASSED
Branch business-builder, commission management (27 Dec 2026): unit+integration 880/880 PASS, E2E 45/45 PASS, lint, types and build PASS; test data, simulated payments and simulated messages only, nobody was paid and no code can pay anyone; KI-1 and KI-2 still open; Yes tests NOT PASSED
Branch business-builder, invoices and quotes paid in agreed parts (26 Dec 2026): unit+integration 850/850 PASS (849 in the full run; one new test had an incomplete sample row, corrected and rerun), E2E 44/44 PASS locally (GitHub then found the hand-edited parts 7 px too wide on a phone; reproduced at 320 px, fixed, T36, T37 and T57 rerun), lint, types and build PASS; simulated Paystack and WhatsApp only, no real payment; KI-1 and KI-2 still open; Yes tests NOT PASSED
Branch business-builder, a fuller weekly briefing for the owner (26 Dec 2026): unit+integration 838/838 PASS (one group ran out of time and was run again in parts), E2E 43/43 PASS, lint, types and build PASS; shown inside Torch only, not emailed; KI-1 and KI-2 still open; Yes tests NOT PASSED
Branch business-builder, a whole list of items with their details from Excel, CSV or a paste (26 Dec 2026): unit+integration 834/834 PASS, E2E 43/43 PASS, lint, types and build PASS; made-up lists only, no real vendor's file; KI-1 and KI-2 still open; Yes tests NOT PASSED
Branch business-builder, booking reminders by an off-by-default switch and photos in replies (26 Dec 2026): unit+integration 817/817 PASS, E2E 42/42 PASS (T54 and T55 rerun after a last change to the photo tick box), lint, types and build PASS; simulated WhatsApp and a simulated Meta server only; KI-1 and KI-2 still open; Yes tests NOT PASSED
Branch business-builder, sales engine for any kind of business: set-up from one sentence, matching, bookings, follow-up (26 Dec 2026): unit+integration 805/805 PASS, E2E 41/41 PASS, lint, types and build PASS; simulated WhatsApp only, no AI needed; a workflow race found and fixed; KI-1 and KI-2 still open; Yes tests NOT PASSED
Branch business-builder, memory for each agent: learns by itself, owner can tell, keep, forget and limit it; customer erasure cleans it (26 Dec 2026): unit+integration 776/776 PASS (774 in the full run; the video test of KI-2 failed under load and passed alone, one test added afterwards), E2E 40/40 PASS, lint, types and build PASS; simulated AI only, KI-1 and KI-2 still open; Yes tests NOT PASSED
Branch business-builder, Workforce Builder step 7: ready-made agents shared without private data, reviewed, added with consent; simpler builder; brand isolation and delegation limits (26 Dec 2026): unit+integration 762/762 PASS (761 in the full run; one guard list got the new file and that file was rerun), E2E 39/39 PASS, lint, types and build PASS, backup and restore of the test database PASS; simulated services only, nothing sold, KI-1 and KI-2 still open; Yes tests NOT PASSED
Branch business-builder, Workforce Builder step 6: partners, checked terms, approved messages, ready Partnership Agent, proposed Infarate contract (26 Dec 2026): unit+integration 738/738 PASS (one video test failed once under heavy load, KI-2; after a last change to the Infarate offer the partner file was rerun, 33/33), E2E 38/38 PASS, lint, types and build PASS; simulated partner website, email and Infarate only; KI-1 and KI-2 open; Yes tests NOT PASSED
Branch business-builder, Workforce Builder step 5: departments, better versions of agents, warnings and waiting for AI limits (26 Dec 2026): unit+integration 705/705 PASS, E2E 37/37 PASS, lint, types and build PASS; simulated models only; KI-1 still open; Yes tests NOT PASSED
Branch business-builder, Workforce Builder step 4: agents, workflows and tests from plain words, drawn map as editor, tests that hold back an agent (25 Dec 2026): unit+integration 692/692 PASS (75 files; one test-list entry added and that file rerun), E2E 36/36 PASS, lint, types and build PASS; simulated models only, so the quality of real plans is not known; KI-1 still open; Yes tests NOT PASSED
Branch business-builder, Workforce Builder step 3: workflows with approvals, questions, waits, restarts, five ways to start, try-out and a record of every step (25 Dec 2026): unit+integration 680/680 PASS (74 files; one test-list entry added and that file rerun), E2E 35/35 PASS (34 in the full run; T48 had wrong selectors, corrected and rerun), lint, types and build PASS; simulated models and a fake local service only; KI-1 still open; Yes tests NOT PASSED
Branch business-builder, Workforce Builder steps 1 and 2: own tools without code, goals and permissions per agent (25 Dec 2026): unit+integration 659/659 PASS (73 files), E2E 34/34 PASS (33 in the full run; T47 had a wrong selector, corrected and rerun), lint, types and build PASS; own tools called only a fake local service, agents used only simulated models
Branch business-builder, orders read from chats, prepared steps and automatic follow-up (25 Dec 2026): unit+integration 648/648 PASS (72 files; one test-list entry corrected and that file rerun), E2E 33/33 PASS, lint, types and build PASS; simulated WhatsApp and simulated AI only, both new switches are off by default; KI-1 still open; Yes tests NOT PASSED
Branch business-builder, Today page with "Needs you" and unpaid invoices, safe repeats and kept drafts on weak networks (25 Dec 2026): unit+integration 628/628 PASS (70 files), E2E 32/32 PASS, lint, types and build PASS; slow 3G simulated only, no real phone tested; KI-1 still open; Yes tests NOT PASSED
Branch business-builder, private customer chats, full download, several plans, discounts, consented automatic payments and revenue page (25 Dec 2026): unit+integration 620/620 PASS (69 files), E2E 31/31 PASS, lint, types and build PASS, upgrade from migration 038 with data PASS, no known vulnerable packages; billing and automatic payments are off, no real payment or Paystack call has been made; open problem KI-1 in docs/known-issues.md; Yes tests for stages 1 to 6 and Part 6 NOT PASSED
Branch business-builder, monthly plan (26 Dec 2026): unit+integration 579/579 PASS (66 files), E2E 30/30 PASS, build PASS; billing is off until the owner sets a price; no real payment has been made. T42 failed once while opening a page and passed the next 8 runs; cause not found
Branch business-builder, sign-up, guided set-up and lists (25 Dec 2026): unit+integration 572/572 PASS (65 files), E2E 29/29 PASS, build PASS; all simulated, no real business has signed up yet, Yes tests for stages 1 to 6 and Part 6 NOT PASSED
Branch business-builder, stage 6 fashion pack (25 Dec 2026): unit+integration 536/536 PASS (63 files), E2E 28/28 PASS, build PASS; all simulated, Yes tests for stages 1 to 6 NOT PASSED
Branch business-builder, stage 5 orders, stock, automatic answers, voice notes (24 Dec 2026): unit+integration 522/522 PASS (62 files), E2E 27/27 PASS, build PASS; all simulated, Yes tests for stages 1 to 5 NOT PASSED
Branch business-builder, stage 3 proof of value (24 Dec 2026): unit+integration 496/496 PASS (59 files), E2E 24/24 PASS, build PASS; Yes tests for stages 1 to 3 NOT RUN (need live customers and money)
Branch business-builder, agents use money and inbox features (24 Dec 2026): unit+integration 487/487 PASS (58 files), E2E 23/23 PASS, build PASS; no real AI model, WhatsApp or Paystack used
Branch business-builder (24 Dec 2026): website builder, results and hosting limits (docs/hosting.md): unit+integration 424/424 PASS (54 files), E2E 22/22 PASS, all local and simulated
Implemented: see "Implemented" below
Verification (session 6, current code): lint PASS · typecheck PASS · unit+integration 410/410 PASS (52 files; commercial renders use real FFmpeg) · next build PASS · Playwright E2E 21/21 PASS (24 Dec 2026, branch dream-engine). Meta Unified Login (Facebook Pages + Instagram via Facebook Login for Business) is tested only against a SIMULATED Graph API; not live-verified. Facebook and TikTok tested against simulated APIs only. Agents, collaboration, memory and missions tested with SIMULATED models only (AI SDK mocks; a fake OpenAI-compatible server in E2E, with a mission executed by the real worker); no real AI provider called (320/390/768/1440 px overflow checks include every new page)
Live provider evidence: NOT RUN for any platform. No LinkedIn, YouTube, Instagram or Google Ads credentials exist in this environment; no real post has been made. YouTube and Instagram are tested only against SIMULATED APIs built from the official docs. Live publishing remains UNVERIFIED
UI evidence: actual local screenshots with MOCK data in docs/screenshots/ (mock-*.png), 390px and 1440px
Dependencies reused: see THIRD_PARTY.md (Next.js 16.5.1, Graphile Worker 0.18.1, Sharp 0.35.6, FFmpeg, Zod 4, Luxon, jose, Argon2, opentype.js + Inter OFL, Tailwind 4, Playwright, Vitest)
Known limitations: see below
External blockers: LinkedIn developer app + credentials; Google Cloud project (YouTube OAuth verification + compliance audit); Meta app + App Review (Instagram); Google Ads developer token; owner-authorized always-on host/DNS; approval for first public test post; verified product facts/links/covers
Next highest-priority task: first live text post (L01–L02) once credentials exist, then image, then video
Git: branch `main` pushed to https://github.com/DavidKelvin653/Torchgrowth (remote was empty; normal push, no force). Tag `v0.1.0-mvp` (→ 5944864) exists locally but the tag push was refused with HTTP 403 by the session's GitHub access; create it on GitHub (see final report)
```

## Commands run and results

| Command | Result |
|---|---|
| `pnpm lint` | PASS (0 problems) |
| `pnpm typecheck` | PASS |
| `pnpm test` (Vitest, real PostgreSQL 16 `torch_test`) | 12 files, **103 passed, 0 failed** |
| `pnpm build` | PASS (all routes dynamic) |
| `PW_CHROMIUM_PATH=/opt/pw-browsers/chromium pnpm test:e2e` | **9 passed, 0 failed**: Next dev server + real worker process + `torch_e2e` DB, MOCK provider |
| `pnpm audit --prod` | No known vulnerabilities |
| Production boot, insecure config (`http` redirect URI) | `next start` exits 1 with "Refusing insecure production configuration" |
| Production boot, mock enabled / http base URL (worker) | Worker refuses to start (both cases) |
| Production boot, secure config | `/api/health/ready` → `{"status":"ok","database":"ok","worker":"ok"}`, `/login` 200, unauth API 401 |
| Worker SIGTERM (`node --import tsx src/worker/main.ts`) | Logs "worker shutting down", exits 0 |
| `scripts/backup.sh` → `scripts/restore.sh` into isolated DB (T22) | 2 posts / 1 campaign / 7 occurrences / 3 assets restored; asset files 3/3; publishing forced STOPPED; non-empty target refused; wrong passphrase rejected |
| `docker compose up` | **NOT RUN**: no Docker daemon in the build environment |

## Session 5 (17 Dec 2026): MVP 2
All new code reuses the existing architecture (Next.js, PostgreSQL, Graphile Worker); no new servers and no new runtime dependencies. Migrations `003`–`005`.
- **Shared platform architecture**: one OAuth framework (`src/providers/oauth.ts`) for LinkedIn, YouTube, Instagram and Google Ads (PKCE where supported, encrypted verifier, token refresh with per-provider early-refresh window, revoke); platform-specific options validated with strict schemas and locked on approval (immutability trigger); per-connection API quota ledger; signed, 1-hour public media URLs (with on-the-fly JPEG conversion for Instagram).
- **YouTube** (`docs/youtube-setup.md`): Shorts and long-form via resumable upload (lost final response resolved through the session, no duplicates), thumbnails, read-back of effective privacy, statistics + Analytics metrics, YouTube Studio page with vertical-video and thumbnail generation. Endpoints from Google's discovery documents.
- **Instagram** (`docs/instagram-setup.md`): Instagram Login OAuth (short → 60-day token, automatic refresh), images, Reels and carousels via containers → status polling → `media_publish` → read-back; publishing-limit check; a lost publish response is resolved through the container status (never a blind retry); insights and comments; Instagram Studio page. Built from Meta's docs (Publish Content, IG User Media, Content Publishing Limit, IG Media Insights, Business Login), fetched 17 Dec 2026.
- **Ten tracking bots** (`docs/mvp2-growth.md`): Performance, Trends, Competitor, Conversion, Advertising, GitHub, Opportunity, Feedback, Strategy, Guardian. Configurable schedule, daily limits, state, run logs, back-off, enable/disable; all off by default.
- **Growth intelligence & optimization**: per-platform/format performance, best windows, YouTube audience analysis, prepared A/B variations (drafts awaiting approval; never auto-published).
- **Conversions**: tracked short links `/r/{code}` (no IPs stored), manual or HMAC-signed webhook conversions, CPA/ROAS.
- **Boost Centre**: Google Ads read-only reporting (`searchStream` only; never `mutate`), budget plans, ROAS, promotion previews. Meta ads: not implemented (needs `ads_read` + App Review); shown as *Not available yet*.
- **Dashboards**: Growth Intelligence, Tracking Bots, Instagram Studio, YouTube Studio, Competitor Intelligence, Opportunity Centre, Conversion Analytics, Boost Centre, Daily Growth Reports. Every platform shows connected / needs connection / not configured / permission restricted / unavailable honestly.
- Bugs found by tests and fixed: quota SQL parameter typing; YouTube 308 handling under `redirect:"error"`; Guardian ambiguous column; bot run before rows existed; card overflow at 320 px; analytics re-auth message named LinkedIn for every platform.

## Session 4 (17 Dec 2026): pre-LinkedIn launch readiness
- **Go Live Checklist** (`/launch`): live status of every step before the first real post. Covers app credentials (set/missing only, never values), the exact redirect URL with a copy button, API-version sanity, HTTPS, connect + confirm, live token test, product facts/link, worker + emergency stop, a Metricool duplicate reminder, `ALLOW_LIVE_PUBLISH`, and a first-post sequence (text → image → video → carousel).
- **Dry-run "What will be sent to LinkedIn"** on every unsent post: the endpoint, headers (token never shown), media upload steps, and the exact JSON body. Built by the same `buildPostBody` used by the real send. Plus a per-post **Ready to send?** pre-flight list mirroring the worker's gates.
- **API version check**: rejects malformed, future or ≥12-month-old `LINKEDIN_API_VERSION`; warns from 9 months.
- **Android install (PWA)**: PNG + maskable icons, full manifest with shortcuts, service worker that caches only content-hashed build assets, icons and a static offline page (never pages, API responses or media), and an **Install app** button when Chrome offers installation. Verified on a production build: Chrome's only installability error was "in-incognito" (a property of the test browser, not the app); offline navigation shows the offline page; cache held 14 static entries and no pages or API data. Real-phone installation still needs the HTTPS server.

## Session 3 (15 Dec 2026): functional phase 2

| Priority asked | Delivered | Status |
|---|---|---|
| Complete + verify live LinkedIn publishing | "Test connection" (live token check via `/v2/userinfo`), daily automatic health check, endpoint checklist | **BLOCKED**: no LinkedIn app credentials. Nothing live can be verified until the owner supplies them (see blockers) |
| Intelligent content + campaign optimization | Thompson-sampling bandit over content angles (`src/domain/optimizer.ts`), used by the campaign planner in "learn" mode; rewards from real engagement (relative to workspace median) or owner approval/edit/reject feedback; per-campaign UI with observations, signal source, chance-best; selection reason stored on each generated revision | DONE (tested) |
| Video/image generation | LinkedIn **PDF carousels** (pdfkit, MIT, maintained) from the deterministic graphics engine with slide previews; template videos now have subtle zoom motion and optional **owner-licensed music** (loudness-normalised, faded); audio uploads validated by magic bytes + ffprobe | DONE (tested with real FFmpeg/PDF output) |
| Real performance analytics | `post_metrics` table; hourly worker job collects LinkedIn member post analytics at 1h/24h/72h/7d **when the connection has `r_member_postAnalytics`**; owner-entered figures (labelled) otherwise; Analytics page by angle/format/hour with sample sizes; mock posts excluded | DONE locally; LinkedIn analytics endpoint tested only against a SIMULATED API |
| 24/7 autonomous operation | Daily `daily_ops` job (connection health probes, deduplicated token-expiry warnings at 7d/1d, cleanup of sessions/rate limits/OAuth states/temp renders); worker exits after ~2.5 min of DB loss so the supervisor restarts it; Docker worker healthcheck; failed background jobs surfaced on the dashboard | DONE (tested; worker run verified) |
| Additional platforms | Platform registry with per-platform text/hashtag/media rules and the real access each needs (`src/providers/platforms.ts`); provider contract extended (documents, health check, metrics) | Prepared. **No new platform adapter**: each requires that platform's app approval/credentials |
| Ad budget intelligence (owner pays platforms directly) | Ad Budget Planner: daily budget, projections, cost per sale, break-even, max affordable CPC, pacing vs. recorded real spend; no built-in benchmarks; never touches ad money | DONE (tested) |

Bugs found by tests this session and fixed: pdfkit crashed every page importing media code under the Next.js bundler (externalized + lazy-loaded); template videos with motion could end 33 ms under the 15 s minimum (timing target raised to 15.1 s).
Note: the final E2E run (10/10) happened before the 15.1 s timing constant change, which only affects video rendering and was re-verified by the integration suite (131/131).

## Session 2 (15 Dec 2026)
- Remote inspected: `DavidKelvin653/torchgrowth` had no branches, tags or commits, so nothing to preserve. Push attempted without force and refused with 403 (no write access for Claude). See "External blockers".
- Secret scan of every commit (regex scan of full `git log -p` + Yelp `detect-secrets` on each commit tree): no real credentials. Eight flagged values are intentional throwaway test fixtures (`torch_dev_only`, `test-client-secret`, `e2e-owner-password-123`, test session secrets). No personal email in history. `.env`, `data/`, backups and scratch files are untracked.
- Added: **workspace deletion UI + API** (type-name confirmation; revokes tokens, deletes data and media files; refuses during an in-flight send; audit kept without workspace link). Spec §10.
- Added: **per-user rate limits** on generation, rendering, uploads, publish-now and OAuth start (Postgres-backed).
- Added: **template video renderer** (P1 item previously deferred): 3–5 scenes from approved copy, 15–30 s, 1080×1080 H.264, no audio, CPU-only FFmpeg on the worker; Studio "Make 15–30s video" with polling and real preview; publishes through the existing video path. Tests check duration, codec, no audio, non-blank frames at opening/transitions/midpoint/end, distinct scenes, overflow rejection.
- Added: `pnpm sbom` → `docs/sbom.cdx.json` (CycloneDX 1.5, 114 production components).
- UI polish pass (closer to the reference designs, real data only): hand-built SVG torch artwork with flame flicker (disabled under reduced-motion); dashboard hero banner with real worker uptime; gradient/glow card depth and icon tiles; "Active campaigns" panel with progress from real occurrence receipts; sidebar "Ready to publish?" card with a real setup checklist (replaces the reference's marketing claims); profile menu (email, settings, sign out); "Ads Manager · Later" nav item leading to an honest roadmap page (no ad controls). Template-video text scenes are now vertically centred.
- Bugs caught by screenshot review and fixed: sidebar card clipped at 900px height; torch SVG invisible on phones (duplicate gradient ids resolving to a hidden copy).
- Verification after polish: lint PASS · typecheck PASS · 112/112 unit+integration PASS · build PASS · E2E 9/9 PASS. (A mid-run PostgreSQL stop in the container caused a transient ECONNREFUSED; re-run after restarting the DB passed.)

## Bugs found and fixed by the tests in session 1
- Zod 4 `.partial()` kept `.default()` values, so `PATCH /api/products/:id {confirmUrl:true}` **wiped approved facts**, and campaign PATCH could reset the approval mode. Fixed with default-free base schemas; regression test added.
- Media file endpoint returned 404 when the workspace cookie was unset; it now authorizes by membership of the asset's own workspace (cross-workspace access still 404, E2E-tested).
- Refused connections behind multi-address connects could be misclassified as "ambiguous"; classification hardened.
- Campaign preparation failed with "too similar" when one angle repeated a recent post; it now rotates facts, then angles.
- Mobile overflow at 320–390px (long button labels, calendar header) fixed; T20 passes at 320/390/768/1440.
- Insecure production config only failed per request; it now refuses at server boot (`src/instrumentation.ts`).

## Implemented (F-requirements)

| ID | Status | Notes |
|---|---|---|
| F01 login + workspaces | DONE | Owner created by CLI (no default password, no sign-up); Argon2id; hashed session IDs; CSRF token + Origin check; login rate limit; workspace isolation enforced server-side with composite FKs |
| F02 LinkedIn OAuth + binding | DONE (live NOT VERIFIED) | state/nonce, id_token JWKS verification, userinfo cross-check, explicit confirmation, mismatch protection, encrypted tokens, expiry/scope display, revoke on disconnect |
| F03 assets + products | DONE | Magic-byte sniffing, re-encode, size/pixel limits, rights confirmation, URL confirmation, facts versioning |
| F04 Content Studio | DONE | Manual composer, deterministic generation (no model needed), optional OpenAI-compatible AI with Zod + claim guards, live validation, exact preview |
| F05 publishing | DONE (live NOT VERIFIED) | Text, image, multi-part video against REST API; simulated-API tests only |
| F06 calendar | DONE | Month grid (desktop) + agenda (phone); schedule/reschedule from post page. No drag-and-drop |
| F07 recurring campaigns | DONE | Weekdays, time, IANA tz (DST-safe), start/end, manual/auto approval, rotation, caps, pause/resume/stop, re-authorization on policy change |
| F08 worker | DONE | Graphile Worker, transactional enqueue, atomic send claim, lease-based stale-send detection, bounded retries, heartbeat, graceful shutdown |
| F09 evidence | DONE | Provider receipt, author, revision hash, derived link, PROVIDER_ACCEPTED / READBACK_VERIFIED / OWNER_VERIFIED, mock flag |
| F10 dashboard | DONE | Real counts only; bot/worker/account health; notifications; emergency stop |
| F11 media | DONE | 3 Sharp templates (vector text, overflow detection, no cover distortion), video probe/decode-check/normalize to H.264/AAC |
| F12 deployment | PARTIAL | Docker/Compose/Caddy docs written but untested; production mode verified on host; not deployed; devices-off NOT VERIFIED |
| F13 cost controls | DONE | Templates by default; AI only if owner-configured; usage ledger; no paid fallback |
| F14 security | DONE | See tests T01, T02, T14, T19, T21; workspace deletion UI; API rate limits; CSP present but still allows `'unsafe-inline'` scripts (Next.js without nonces) |
| F15 analytics | NOT IMPLEMENTED | Operational counts only, labelled; LinkedIn analytics need restricted scopes |
| Template video renderer | DONE (session 2) | FFmpeg CPU slideshow 15–30 s; uploaded-video posting also implemented; live LinkedIn video NOT VERIFIED |

## Automated test coverage of spec IDs
T01 ✓ · T02 ✓ · T03 ✓ · T04 ✓ · T05 ✓ · T06 ✓ · T07 ✓ (real Graphile runner) · T08 ✓ · T09 ✓ · T10 ✓ · T11 ✓ (Lagos + New York DST gap/overlap) · T12 ✓ · T13 ✓ · T14 ✓ · T15 ✓ · T16 ✓ · T17 ✓ · T18 ✓ (mock + simulated API) · T19 ✓ · T20 ✓ · T21 ✓ · T22 ✓ (scripted, run manually; not in CI) · T23 ✓ · T24 ✓ · T25 ✓ · T26 ✓

## Full-fit spec
| Part | Code | Live Yes test |
|---|---|---|
| 1.1 Live WhatsApp, 1.3 waiting customers, 1.6 costs | Built, simulated Meta server only | NOT RUN |
| 2 Invoices, Paystack, proof, reminders, records | Built, simulated Paystack server only | NOT RUN |
| 1.2, 1.4, 1.5 and parts 3 to 7 | Not built | NOT RUN |

## Live acceptance gates (owner)
L01–L10: **NOT RUN**. All require the LinkedIn app, owner approval and (L06/L08) an always-on host. The seven-day soak (L08) cannot begin until a real recurring schedule is active.

## Blockers (owner actions), in priority order
1. **LinkedIn developer app + credentials** (`docs/linkedin-setup.md`), then approval for one public test post. Blocks live publishing, live media, live analytics and the 7-day trial run.
2. **LinkedIn analytics access**: automatic metrics need the app to be granted `r_member_postAnalytics` (LinkedIn "Member Post Analytics"). Add it to `LINKEDIN_SCOPES` once granted. Until then, owner-entered figures drive analytics and optimization.
3. **Always-on HTTPS server + domain** (owner-paid, owner-chosen) for 24/7 operation and the Android install.
4. **Git tag `v0.1.0-mvp`** must be created on GitHub by the owner (this session's GitHub access refuses tag pushes).
5. **YouTube**: Google Cloud project, OAuth client, OAuth consent verification, and the YouTube API compliance audit (until passed, API uploads are forced private). `docs/youtube-setup.md`.
6. **Instagram**: professional account, Meta app (Instagram API with Instagram Login), App Review for the four `instagram_business_*` permissions, public HTTPS `APP_BASE_URL`. `docs/instagram-setup.md`.
7. **Google Ads reporting**: developer token (Basic access for production accounts). **Meta ads reporting**: not built; needs `ads_read`, App Review and business verification.
8. `CONVERSION_WEBHOOK_SECRET` if a store/checkout will post conversions.
9. Remaining platforms (X, TikTok, Threads, Facebook Pages, LinkedIn Pages) each need the owner's developer app/approval (platform registry).

## Known limitations
- LinkedIn request/response shapes are unverified against live LinkedIn (docs host unreachable from build env). See `docs/linkedin-integration.md`.
- No read-back verification (restricted scope); evidence stops at provider acceptance until the owner verifies.
- Docker image/Compose untested (no Docker daemon in build environment).
- No email notifications (in-app only).
- LinkedIn document (carousel) and analytics endpoints are implemented from documentation knowledge and tested only against a simulated API.
- The optimizer chooses content angles only; posting days/times are never changed automatically (they are part of the authorized policy). It needs real signals; with little data it mostly explores.
- Campaign posts can't be individually rescheduled (cancel and create a one-off post instead).
- CSP allows inline scripts.
- YouTube and Instagram request/response shapes come from official docs and are tested only against simulated APIs; YouTube quota unit costs are conservative defaults, not taken from the discovery documents.
- Instagram: no Stories, collaborators, user/location tags or resumable uploads; images rely on Meta fetching from the public app URL. Instagram metrics can lag up to 48 hours.
- Competitor intelligence is YouTube-only (public channel data); no scraping anywhere.

## Completion matrix, docs/studios-spec.md (1 Jan 2027, branch `business-builder`)
Automatic tests only. Nothing here was tried by real members or on a real phone, and nothing is deployed. Details: `docs/studios.md`.

| Part | Tests | State |
|---|---|---|
| Two studios | T13, T14 | DONE |
| Guided start | T17, T18, T19 | DONE |
| Shared missions | T15, T16, T20 | DONE |
| TorchRise | T21 to T26 | DONE in simulation, real phone PENDING |
| TorchRise conversation in place of a phone call (voice and text, interruptions, briefing, commitments, tasks by voice, history and privacy) | owner's request | DONE in automatic tests; microphone, voices and a model on a real phone PENDING; a web page cannot open itself when closed |
| Careers and professional tools | T27 to T33, T39 | DONE; voice on a real phone and the AI coach with a real model PENDING |
| Widgets inside Torch, sharing | T36, T37, T38 | DONE as a page; real home-screen widgets and the floating shortcut NOT BUILT (need a native app), real phone PENDING |
| Member network, partner handoffs | T34, T35 | DONE, closed by default; groups, events, partner offers and live partners NOT BUILT |
| Ads Manager | owner's request, design 04 | DONE in simulation; Meta app review, a real account and the owner's permission PENDING; Google, TikTok, LinkedIn and X ads are placed by hand |
| Growth screens of the design (thirteen screens, `docs/growth-screens.md`) | owner's pictures of 2 Jan 2027 | DONE in automatic tests; real YouTube and Meta figures and a real phone PENDING |
| Growth menu as in the design | owner's request | DONE, studios on and off, phone drawer |
| Tracker workstream | T01 to T12 | PHASE 1 DONE (Listening), closed by default; T07 and T09 in automatic tests; connected sources, posting and digests NOT BUILT |
