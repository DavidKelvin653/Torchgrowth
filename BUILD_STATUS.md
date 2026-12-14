# Build status

Last updated: 14 Dec 2026 (first development session). Everything below was actually run in the build environment unless marked otherwise.

```text
Milestone: P1 release candidate (local, mock-verified). P0 live slice: BLOCKED (LinkedIn app credentials + owner approval needed)
Implemented: see "Implemented" below
Verification: lint PASS · typecheck PASS · unit+integration 103/103 PASS (12 files) · next build PASS · Playwright E2E 9/9 PASS
Live provider evidence: NOT RUN. No LinkedIn credentials; no real post has been made
UI evidence: actual local screenshots with MOCK data in docs/screenshots/ (mock-*.png), 390px and 1440px
Dependencies reused: see THIRD_PARTY.md (Next.js 16.5.1, Graphile Worker 0.18.1, Sharp 0.35.6, FFmpeg, Zod 4, Luxon, jose, Argon2, opentype.js + Inter OFL, Tailwind 4, Playwright, Vitest)
Known limitations: see below
External blockers: LinkedIn developer app + credentials; owner-authorized always-on host/DNS; approval for first public test post; verified product facts/links/covers
Next highest-priority task: first live text post (L01–L02) once credentials exist, then image, then video
Git: local repository /home/user/torch-growth, branch main. Not pushed: no owner-authorized remote has been provided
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

## Bugs found and fixed by the tests this session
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
| F14 security | DONE | See tests T01, T02, T14, T19, T21; CSP present but still allows `'unsafe-inline'` scripts (Next.js without nonces) |
| F15 analytics | NOT IMPLEMENTED | Operational counts only, labelled; LinkedIn analytics need restricted scopes |
| Template video renderer | DEFERRED to P1.1 | As permitted by the spec; uploaded-video posting is implemented |

## Automated test coverage of spec IDs
T01 ✓ · T02 ✓ · T03 ✓ · T04 ✓ · T05 ✓ · T06 ✓ · T07 ✓ (real Graphile runner) · T08 ✓ · T09 ✓ · T10 ✓ · T11 ✓ (Lagos + New York DST gap/overlap) · T12 ✓ · T13 ✓ · T14 ✓ · T15 ✓ · T16 ✓ · T17 ✓ · T18 ✓ (mock + simulated API) · T19 ✓ · T20 ✓ · T21 ✓ · T22 ✓ (scripted, run manually; not in CI) · T23 ✓ · T24 ✓ · T25 ✓ · T26 ✓

## Live acceptance gates (owner)
L01–L10: **NOT RUN**. All require the LinkedIn app, owner approval and (L06/L08) an always-on host. The seven-day soak (L08) cannot begin until a real recurring schedule is active.

## Known limitations
- LinkedIn request/response shapes are unverified against live LinkedIn (docs host unreachable from build env). See `docs/linkedin-integration.md`.
- No read-back verification (restricted scope); evidence stops at provider acceptance until the owner verifies.
- Docker image/Compose untested; no SBOM generated yet.
- No UI for permanent workspace deletion (SQL documented in `docs/privacy.md`); no email notifications (in-app only).
- Campaign posts can't be individually rescheduled (cancel and create a one-off post instead).
- CSP allows inline scripts; API rate limiting exists only for login.
