# TORCH GROWTH BOT — FIRST MVP BUILD SPECIFICATION

**Version:** 1.0 | **Prepared:** 14 December 2026 | **Audience:** Claude Code / TorchCo engineering

**Status:** Approved direction from the product discussion; implementation specification, not a claim of completed software. Technical stack, schema and thresholds below are proposed engineering defaults. The owner must provide credentials, approved brand assets, verified purchase links and deployment authorization.

## 0. Start here: instructions to Claude Code

Build Torch Growth as a functional, production-minded, mobile-responsive AI marketing application. This document is the master scope for the first MVP. Its overriding objective is to get the owner publishing real organic LinkedIn posts for Money Mechanics Masterclass (MMM) and the book catalogue as quickly as possible, then expand the product into a full Metricool alternative.

**Do not spend the first week building a mock dashboard, an agent framework, or paid advertising. Deliver a vertical slice: connect the correct account → create/preview content → schedule → render/upload media → publish → show genuine publication evidence.**

- Inspect the current working directory, Git status, existing architecture and any prior implementation. Preserve existing working functionality; do not reset or overwrite unrelated work. If empty, scaffold the stack in section 5. Never invent a repository or assume a push has succeeded.
- Read the actual UI images in `ui-references/` if provided. Use them as design direction, not as flat screenshots to display inside the app. Use the accessible implementation details in section 4 if images are absent.
- Use multiple maintained GitHub projects/libraries to accelerate implementation. Verify licences, versions, compatibility, runtime and API access before incorporating them. Prefer small, well-tested modules over merging whole products.
- Implement one end-to-end slice at a time. Run tests, type checks and builds; fix regressions. Record verified progress in `BUILD_STATUS.md`, with actual commands, outcomes, blockers and next steps. Commit coherent changes locally. Push only to an owner-authorized repository using the available credentials.
- Continue on independent tasks if blocked by external authorization. Do not bypass permissions, fabricate integrations, silently switch accounts, claim mock tests are live tests, or spend money without approval.
- Ask only for genuinely indispensable owner actions (OAuth consent, secrets, approval to publish publicly, infrastructure authorization). The assistant must never request that secrets be pasted into a public chat, committed, or included in screenshots. Use environment variables or a secrets manager.
- Use the strongest available coding model for architecture, OAuth, security and failure recovery; use a faster available coding model for routine implementation if desired. Do not hard-code unverified model names or command-line identifiers. Claude Code is the development tool; its subscription does not automatically provide inference credits for Torch Growth users.

## 1. Product objective and release boundaries

### 1.1 Owner's first real workflow

From a phone or computer, the owner can create a Money Mechanics workspace, connect the intended personal LinkedIn profile, upload approved book covers and promotional assets, enter confirmed purchase links and brand facts, and preview a generated promotional post. The owner can then schedule daily organic content at 09:00 Africa/Lagos and explicitly enable recurring publishing. An always-running worker on an authorized server can publish while the owner's devices are switched off. Each successful publication must be tied to the exact account, approved content revision and provider-returned post ID, with a usable link when derivable and verified.

Money Mechanics is a first customer, not a hard-coded global brand. Other independent workspaces (e.g., MoneyShift Africa, Crystal Garden Estate, author brand, Smart Tech Digital) must have isolated credentials, campaigns, content, history and settings. The owner must confirm which actual account belongs to which workspace. Never migrate or disable existing Metricool schedules automatically; avoid duplicate posting during a controlled cutover.

### 1.2 Release tiers

| Tier | Definition | Target (not a guarantee) |
|---|---|---|
| P0 / first live slice | Correct LinkedIn account, authorized text or image post, real proof; local development and mobile-readable UI | Day 2–3 if permissions available |
| P1 / first MVP | P0 + workspaces, content library, AI-assisted captions, template graphics, uploaded video posting, calendar, recurring schedule, worker, mobile UI, proof, security, restart recovery | Day 3–7 engineering target under favorable conditions |
| P1.1 | Seven consecutive days of reliable live operation; basic analytics only if authorized; additional media polish | After first live deployment and soak test |
| P2 / broader Metricool alternative | Additional platforms, better analytics, competitor insights, approval workflow | Later; separate scope |
| P3 / full Torch Growth | Paid ads manager, campaign optimization, advanced video commercials, marketing intelligence, CRM/inbox/email and accounting | Later; separate scope |

The seven-day live soak starts when the first recurring production schedule is active. It cannot be completed instantly or replaced by a simulated clock. A release candidate can be delivered before the soak is complete, but do not call it a verified Metricool replacement until the acceptance gate passes. External app approval, token access, hosting or debugging may exceed the target.

### 1.3 Scope decisions

**Must implement:** single-owner deployment with secure login; multiple isolated workspaces; personal LinkedIn OAuth; explicit account binding; text and single-image posting; uploaded MP4 video posting after validated endpoint/media support; content generation with user-provided model or deterministic templates; preview; media validation; a simple 15–30 second CPU-friendly template-video renderer if achievable without delaying core publishing; scheduling, calendar, recurring campaign, durable jobs, pause/resume, history, audit log, actual publication evidence, responsive UI, local and user-hosted deployment, backup/restore instructions.

**Must not implement as P1 requirements:** paid advertising API writes, ad budget spending, automatic comments/likes/follows/messages, scraping, password-based browser automation, multi-platform publishing, deep analytics without scopes, AI-generated photorealistic video, autonomous strategy frameworks, native Android/iOS packaging, subscriptions or payment collection, shared TorchCo-funded cloud. Do not hide a missed P1 requirement: identify it explicitly and report partial completion. Simple template video rendering may be deferred to P1.1 if necessary; do not substitute it for uploaded video publishing.

## 2. Functional requirements

| ID | Requirement | Observable result |
|---|---|---|
| F01 | Secure owner login and workspace switching | No cross-workspace reads or writes |
| F02 | LinkedIn OAuth and correct-account confirmation | Actual profile card, consent, stable account binding, scope and expiry status |
| F03 | Asset and product library | Owner uploads assets, confirms facts and destination URLs |
| F04 | Content Studio | Generate or manually edit caption, hashtags, CTA and template graphic; show actual preview |
| F05 | Publishing | Publish text, image and supported video using documented APIs |
| F06 | Calendar | List/week/month or compact mobile agenda; schedule and reschedule unpublished posts |
| F07 | Recurring campaign | Daily/selected days, local timezone, time, selected account, template rotation and pause/resume |
| F08 | Worker | Persistent jobs, leases, recovery, bounded retries, clear state and health |
| F09 | Evidence | Provider receipt, author binding, content/media details and publication link if available |
| F10 | Dashboard | Actual draft/scheduled/published/failed totals, next run, bot and account health |
| F11 | Media | Validate uploads, generate graphics, normalize supported videos, preview final render |
| F12 | Deployment | Works from phone browser over HTTPS; worker remains running when devices are off |
| F13 | Cost controls | Local/self-hosted default; no TorchCo-funded inference or automatic paid fallback |
| F14 | Security | Scoped ownership, encrypted tokens, audit, CSRF, redacted logs, secret isolation |
| F15 | Optional analytics | Retrieve authorized real metrics, otherwise display unavailable with reason |

### 2.1 Core screens and navigation

Dashboard, Connected Accounts, Content Studio, Media Library, Calendar, Campaigns (organic recurring campaigns only), Publication History, Settings. Include workspace selector and worker status. Optional Analytics screen only with real supported data. Ads Manager may be a clearly labeled roadmap item or hidden; no fake charts or nonfunctional ad launch buttons.

Dashboard widgets: bot active/paused/offline, next scheduled post, last success, last failure, posts published over selected period, scheduled count, account attention needed, recent actions, create post button. Use actual database values. No fictional follower counts, ROAS or growth metrics from concept images.

Connections: connected profile name/avatar where available, platform, stable account reference (masked where useful), scope status, token expiry, last check, workspace, confirm/disconnect/reconnect actions. A fresh connection is not enabled for recurring publishing until the owner confirms the destination. Do not expose full tokens or personal email unnecessarily.

Content Studio: select workspace/product/account, compose or generate text, select media or template, edit caption, preview actual raster image/video, show character validation, confirm product and URL, save draft, schedule or explicit publish. Provide an accessible manual path if AI is not configured. Never require an AI model just to schedule existing content.

Campaigns: name, goal, exact account, product rotation, selected weekdays, time, timezone, start/end dates or explicit ongoing setting, approval mode, allowed content types, maximum posts per day, pause and stop controls. Default to draft/approval mode; automatic mode is opt-in and limited by these settings. Changes to destination, product facts, URL or allowed posting frequency require renewed authorization. Pausing prevents new sends; if a network request is already in progress, show its status and do not promise it can be undone.

## 3. Identity, LinkedIn integration and evidence

### 3.1 External prerequisite — do first

The owner or authorized developer needs a LinkedIn developer application and the appropriate products enabled. Follow current LinkedIn documentation for developer app creation, redirect URLs, associated Page/verification if required, and the Share on LinkedIn and Sign In with LinkedIn using OpenID Connect products. Configure the exact HTTPS redirect URI for deployment; local development redirects must satisfy current platform rules. Do not ask for the owner's LinkedIn password or use browser automation to bypass API restrictions.

Use `openid profile` for OIDC account identity and `w_member_social` for personal-profile publishing where granted. Request `email` only if necessary and authorized; do not rely on email for author binding. Organization-page posting and member read/analytics scopes require separate verification and are outside P1. LinkedIn self-service publishing is not a guarantee that every media endpoint or marketing API product is enabled for a given app.

### 3.2 OAuth flow

1. Authenticated workspace owner initiates connection. Store a random one-time state in a short-lived server-side record bound to owner, workspace, redirect URI and purpose. Use OIDC nonce and PKCE where supported and appropriate for the chosen client flow.
2. Redirect to official authorization endpoint; handle cancellation and error states.
3. Validate state, session, expiry, callback and OIDC claims (issuer, audience, nonce, signature, expiry as applicable). Exchange code on server only. Reject replay.
4. Retrieve member identity through documented OIDC userinfo and derive the author identifier exactly as specified for the chosen posting API. Do not guess a person URN from display name or email. Store stable subject/account ID and masked UI reference.
5. Display returned name/avatar plus account reference; require explicit owner confirmation. Same display name is not sufficient identity proof. If reconnect returns another account, never replace the binding automatically; require a new explicit confirmation and keep existing schedules paused.
6. Encrypt access token and any returned refresh token at rest, with keys outside DB. Save granted scopes, expiry and account identity. Request minimal scopes. Never log OAuth code or tokens.
7. Before dispatch, check connection status, scope, expiry, workspace and exact bound author. On expiry/revocation, stop sending, mark `REAUTH_REQUIRED`, notify owner in app, and allow secure reconnection. Programmatic refresh is available only for eligible apps; no assumption of permanent access. Disconnect locally and invoke provider revocation if a supported mechanism is available; otherwise document how to remove authorization at LinkedIn.

### 3.3 Provider adapter

Implement one real adapter with explicit capability flags and a separate mock adapter restricted to tests/demo environments. In production refuse startup with mock publication enabled. Use the API surface actually available to the app. The self-service Share on LinkedIn documentation describes UGC posting; the versioned REST Posts/Images/Videos APIs may be available with appropriate permissions. Do not combine incompatible media URNs or request bodies. Pin a supported API version where needed and record the verified capability matrix in `docs/linkedin-integration.md`. Recheck platform docs at implementation, including media limits, scopes and version sunsets.

```ts
interface PublishingProvider {
  getCapabilities(connectionId: string): Promise<ProviderCapabilities>;
  uploadMedia(input: UploadMediaInput): Promise<MediaReceipt>;
  getMediaStatus(input: MediaStatusInput): Promise<MediaStatus>;
  publish(input: PublishInput): Promise<PublicationReceipt>;
  lookupPublication?(input: LookupInput): Promise<PublicationLookup>;
}
```

`PublishInput` includes exact account identity, approved immutable revision, normalized content, media receipt and local attempt ID. A local attempt ID is not a guarantee of provider-side idempotency. Implement official API timeouts, rate-limit handling, content validation and media processing polling. On documented success, persist response status, returned post URN/ID and non-sensitive request correlation identifiers. A successful create response proves provider acceptance, not necessarily public visibility. Show these as distinct evidence levels.

If a valid permalink can be derived using documented/verified behavior, expose it with a label such as **Open on LinkedIn**. If the provider does not supply a link, store the URN and provide the owner's profile/activity verification instructions rather than invent a link. If read-back access is unavailable, record owner confirmation manually for the initial real tests. Separate `PROVIDER_ACCEPTED`, `READBACK_VERIFIED` and `OWNER_VERIFIED` evidence states; only claim verified publication when supported.

### 3.4 Media posting

Text: validate current limits and author. Image: upload to the supported endpoint, record image URN/asset, wait for readiness if required, then publish the post with correct media reference. Video: accept MP4, normalize via CPU FFmpeg where necessary, use the documented upload and finalization sequence (including chunking/part completion when required), poll readiness, then publish. No media post until the asset is ready. If media access is not granted, show real error and do not publish text instead without explicit user approval.

Do not assume `r_member_social` or `r_member_postAnalytics`; analytics may require additional permissions. If absent, show local operational metrics and explain the distinction. No scraping profiles to fill analytics gaps.

## 4. Premium UI requirements

The black-and-orange interface approved in the product discussion is the design baseline. Build an application, not a static landing page. Preserve visual identity, clear hierarchy, useful density and high readability rather than replicating every decorative concept element.

| Design token | Suggested initial value |
|---|---|
| Background | `#0B0D10` |
| Surface | `#14171C` |
| Elevated surface | `#1B2027` |
| Primary / ember orange | `#FF6A27` |
| Main text | `#F5F6F8` |
| Muted text | `#A6AFBB` |
| Border | `#2B3038` |
| Success / warning / danger | distinct accessible colors, icon and text |
| Radius | 10–14px cards; 8–10px controls |
| Font | system or appropriately licensed Inter-like sans serif |

Use spacing scale 4/8/12/16/24/32. Keep sidebar on desktop, collapse on tablet, compact bottom navigation or menu on phone. Design at 390px, 768px and 1440px; support 320px without horizontal overflow for essential actions. Use touch-friendly targets (aim 44px), keyboard focus, reduced-motion support, labeled controls and contrast checks. Keep the UI quick on lower-end phones; no mandatory 3D mascot, heavy animation or giant chart libraries.

Reference files bundled in the optional ZIP:

- `ui-references/01-desktop-dashboard.png` — primary desktop direction.
- `ui-references/02-mobile-dashboard.png` — phone layout direction.
- `ui-references/03-connected-accounts.png` — profile connection and account health.
- `ui-references/04-future-ads-manager.png` — later paid advertising design only.
- `ui-references/05-future-campaign-builder.png` — later advertising campaign design only; adapt layout for organic campaigns as needed.
- `ui-references/06-alternate-dashboard.png` — optional visual inspiration, not an extra scope requirement.

All concept names, connected accounts, numbers and status indicators are illustrative. Replace them with the real runtime data. Capture actual desktop/mobile screenshots after implementation and compare visually. Build responsive web first; add installable PWA metadata/icon only if quick. Do not cache private API responses or credentials in a service worker. Native apps later.

## 5. Architecture and repository acceleration

### 5.1 Proposed fast stack

Use TypeScript throughout. Default: Next.js + React, Tailwind + shadcn/ui, PostgreSQL, a PostgreSQL-backed Graphile Worker queue, a separate long-running Node worker, Sharp for image compositing, FFmpeg/ffprobe for video validation and rendering, Zod for schemas, a mature authentication solution compatible with the chosen framework, and Playwright + Vitest for tests. Pin compatible stable releases and commit a lockfile. Use Docker Compose to run local or self-hosted services. Choose a supported Node LTS release after checking dependencies.

**Why one database-backed queue?** It removes the need for Redis in the first version. If an existing project already has working BullMQ/Redis infrastructure, keep it instead of introducing a second queue. Both are at-least-once execution systems; external publication still needs careful reconciliation. The objective is fewer services, not more architecture diagrams.

```text
Phone / desktop browser (HTTPS)
          |
          v
Next.js application + authenticated API
          |
          +---- PostgreSQL (workspace, posts, schedules, audit, queue)
          +---- private asset storage (local persistent volume initially)
          |
          v
Always-on Node worker / scheduler
          +---- content/template renderer (Sharp, FFmpeg)
          +---- optional user-configured AI provider
          +---- official LinkedIn publishing adapter
```

Separate UI request handling from work that may take minutes. Store media durably. Use authenticated download or short-lived signed URLs; never expose a private bucket or accept arbitrary filesystem paths. Local filesystem can be shared between containers via a persistent mounted volume. If later split across hosts, use owner-funded private object storage. App and worker must share the same durable database and encryption configuration. Avoid an event bus, Kubernetes, vector DB and autonomous multi-agent swarm in P1.

### 5.2 Reusable repositories (evaluate and integrate, not blindly clone)

| Upstream | Use in MVP | Licence / decision |
|---|---|---|
| https://github.com/shadcn-ui/ui | UI primitives | MIT; use selected components |
| https://github.com/graphile/worker | Durable PostgreSQL jobs | MIT; preferred new-project queue |
| https://github.com/taskforcesh/bullmq | Alternative queue | MIT core; only if existing infra makes it preferable; check backend licence |
| https://github.com/lovell/sharp | Graphic composition, validation, resize | Apache-2.0; primary image engine |
| https://github.com/FFmpeg/FFmpeg | Video transcoding, ffprobe, template rendering | Verify exact build flags, LGPL/GPL and codec/distribution obligations |
| https://github.com/microsoft/playwright | Browser and responsive E2E tests | Verify pinned licence; use as test dependency |
| https://github.com/colinhacks/zod | Input and AI output schemas | Verify pinned licence |
| https://github.com/vitest-dev/vitest | Unit/integration tests | Verify pinned licence |
| https://github.com/nextauthjs/next-auth | Candidate owner authentication | Evaluate compatibility/security; adopt only if suitable |
| https://github.com/gitroomhq/postiz-app | Study existing scheduling/publishing patterns; optional separate service | AGPL-3.0; no copying/linking/forking into proprietary core until owner approves compliance plan |
| https://github.com/inovector/mixpost | Alternative social publishing reference | Verify exact edition and licence; do not combine by default |
| https://github.com/remotion-dev/remotion | Optional template video renderer | Conditional commercial licence; check eligibility/terms before use; FFmpeg default |
| https://github.com/BerriAI/litellm | Optional future multi-model gateway | Check licence, dependencies and operations; direct adapter suffices initially |
| https://github.com/langchain-ai/langgraphjs | Optional later orchestration | Not necessary for simple deterministic scheduler; defer |

Use upstream APIs/libraries, not unaudited code copied from the web. Record selected version/commit, source, licence, obligations, purpose, integration method, tests and alternatives in `THIRD_PARTY.md`. Generate notices/SBOM as appropriate. Do not claim that separate-process deployment automatically resolves AGPL or other licence obligations. No paid dependency or hosted service purchase without owner authorization. If licence unclear, implement a clean-room adapter against official docs instead. Review dependency vulnerabilities and remove unnecessary packages.

### 5.3 Suggested project layout

```text
torch-growth/
  CLAUDE.md                         # short pointer to this specification
  TORCH_GROWTH_MVP.md
  ui-references/                    # product design only, not runtime assets
  apps/web/                         # Next.js UI and API
  apps/worker/                      # schedule, render, publish, maintenance
  packages/db/                      # migrations, typed queries, transactions
  packages/domain/                  # models, state machine, rules
  packages/providers/linkedin/      # real adapter + capability checks
  packages/content/                 # templates, AI adapter, validators
  packages/media/                   # Sharp and FFmpeg wrappers
  packages/ui/                      # shared components if actually useful
  tests/e2e/ tests/integration/ tests/fixtures/
  docs/                             # setup, integration, runbook, privacy
  docker-compose.yml
  .env.example
  BUILD_STATUS.md
  THIRD_PARTY.md
```

Simplify to a single package with separate entry points if it materially improves first-slice speed. Keep provider interface isolated to add platforms later. Avoid needless microservices. Establish `pnpm install`, `pnpm dev`, `pnpm worker`, `pnpm db:migrate`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:e2e`, `pnpm build` or documented equivalent scripts. They must actually work.

## 6. Data model and API contracts

Use UUID internal IDs, UTC timestamptz for instants, IANA timezone strings for recurrence, FK constraints, indexes on schedule/job/status queries and transactional migrations. Never derive workspace ownership from user-supplied IDs alone. Use composite workspace-aware FK constraints where feasible.

| Entity | Minimum fields / purpose |
|---|---|
| User | id, login identity, role, createdAt, disabledAt |
| Workspace | id, ownerId, name, timezone, brandSettings, status |
| WorkspaceMember | workspaceId, userId, role; P1 owner only |
| SocialConnection | id, workspaceId, provider, externalAccountId, displayName, avatar, status, scopes, tokenCiphertext, expiry, confirmedAt, tokenKeyVersion |
| Product | workspaceId, name, approvedDescription, approvedFacts, purchaseUrl, currency/price if verified, status |
| Asset | workspaceId, storageKey, sha256, mime, dimensions, duration, byteSize, validationStatus, rightsConfirmed |
| Draft/Post | workspaceId, connectionId, productId, latestRevisionId, campaignId nullable, status |
| PostRevision | postId, caption, mediaAssetId, destinationUrl, authorBinding, contentHash, createdAt, approvedAt/by; immutable after approval |
| Campaign | workspaceId, connectionId, productSelection, timezone, rule, time, starts/ends, approvalMode, maxDailyPosts, status, authorizedPolicyVersion |
| Occurrence | campaignId, intendedLocalDate, localSlot, scheduledAt, revisionId, state, unique occurrence key |
| PublishAttempt | occurrence/post ID, attemptNo, local idempotency key, provider correlation, state, startedAt, completedAt, redactedError |
| Publication | workspaceId, connectionId, revisionId, providerPostId, permalink nullable, acceptedAt, evidenceLevel |
| AuditEvent | actor/service, workspaceId, action, entityId, safe metadata, timestamp |
| WorkerHeartbeat | workerId, lastSeenAt, version, health |
| UsageLedger | workspaceId, provider, purpose, units, estimated/actual cost if available, timestamp |

Enforce unique `(campaign_id, intended_local_date, local_slot)` for recurrence, one logical publication intent per occurrence, and unique provider post ID in the appropriate provider/account domain. Multiple attempts may exist for the same intent. Add locks/transactions around state changes; store evidence before acknowledging job completion. Never duplicate a public post merely because a queue retried a job.

Suggested internal routes (actual framework may vary):

```text
GET/POST    /api/workspaces
GET/PATCH   /api/workspaces/:id
POST        /api/connections/linkedin/start
GET         /api/connections/linkedin/callback
POST        /api/connections/:id/confirm
POST        /api/connections/:id/disconnect
GET         /api/connections
GET/POST    /api/products
POST        /api/assets
POST        /api/content/generate
POST        /api/content/render
GET/POST    /api/posts
POST        /api/posts/:id/approve
POST        /api/posts/:id/schedule
POST        /api/posts/:id/publish-now
POST        /api/posts/:id/cancel
GET/POST    /api/campaigns
POST        /api/campaigns/:id/pause
POST        /api/campaigns/:id/resume
GET         /api/calendar?from=...&to=...
GET         /api/publications
GET         /api/analytics/operational
GET         /api/health/live
GET         /api/health/ready
```

Authenticate all private routes, validate inputs, check workspace membership and entity binding, protect state-changing requests against CSRF, and apply sensible rate/size limits. Publish-now and schedule use durable jobs rather than sending from the browser. Responses carry stable error code, human-readable message and request ID without secrets. Health endpoints expose only minimal non-sensitive status.

## 7. Scheduling, autonomy and reliable execution

### 7.1 State machine

Use explicit durable states instead of one ambiguous `posted` flag:

```text
DRAFT -> AWAITING_APPROVAL -> APPROVED -> SCHEDULED -> QUEUED
  -> RENDERING (if required) -> MEDIA_READY (if required)
  -> SENDING -> PROVIDER_ACCEPTED -> VERIFIED (when evidenced)

At applicable stages:
  -> RETRY_WAIT | REAUTH_REQUIRED | BLOCKED | FAILED
  -> NEEDS_RECONCILIATION (unknown provider outcome)
  -> CANCELLED (before sending only)
```

Persist transitions and reason codes. Never report `VERIFIED` on enqueue, upload completion or an unconfirmed network response. Show actual timestamps. Cancellation/reschedule must invalidate stale jobs via revision/state checks, not merely remove them from the calendar. Hold pending approvals and expired campaigns; never let the worker publish them.

### 7.2 Scheduler algorithm

- Compute occurrences in the campaign's IANA timezone, including future daylight-saving rules for non-Nigerian customers. Example: 09:00 Africa/Lagos is 08:00 UTC on the specified date. Use a maintained timezone-aware library, not a hard-coded global offset. Document handling of ambiguous/nonexistent local times.
- Materialize a rolling seven-day horizon; run a planner periodically (default every minute). Upsert deterministic occurrence keys transactionally. Schedule the due job through the same database transaction where supported, or a transactional outbox with a reconciler. Never rely on an in-memory timer or a browser tab.
- Pre-render or pre-generate tomorrow's content before the due time when enabled. Record immutable content hashes and preview. At publish time verify the campaign is active, authorization version is current, exact bound account is confirmed, post has approval (explicit or policy-bound automatic), and asset/URL remain valid.
- Use database locking or atomic conditional transition to claim a logical publishing intent. Do not hold a database transaction across a slow network request. Preserve a durable sending intent; use leases for preparation and watchdogs for stuck work. A stale `SENDING` state means unknown outcome, not permission to send again.
- Enforce one logical post per occurrence and default maximum one organic post per campaign/account per day, with a workspace/account-wide daily safety cap. Enforce rate limits by provider account. If the owner later chooses a higher frequency, require explicit confirmation within provider rules.
- On worker restart, reconcile pending jobs and overdue occurrences; default grace window 60 minutes, then mark missed and ask owner rather than posting an entire backlog. Never silently catch up multiple missed days. Expose last heartbeat, lag, next run, and overdue count.
- Pause a campaign or all bot activity with immediate durable status change. Running jobs must recheck the gate immediately before external send. Provide an emergency global stop that affects future sends but does not claim to cancel in-flight network requests.

### 7.3 Retries and duplicate prevention

At-least-once queue processing does not provide exactly-once external side effects. Treat the following separately:

| Condition | Required behavior |
|---|---|
| Validation error or unsupported media | Fail before sending; clear actionable message |
| HTTP 401 or expired token | Reconnect required; block related schedules |
| HTTP 403 or missing scopes | Stop affected operation; explain permission gap |
| HTTP 429 | Honor Retry-After and provider guidance; use bounded backoff where known safe |
| Failed local generation/upload before post request | Safe bounded retry; reuse valid media receipt when possible |
| Network timeout/disconnect after create may have been sent | Unknown outcome; reconciliation required; no blind retry |
| HTTP 5xx on create with ambiguous commit | Same unknown-outcome treatment unless provider documents safe retry |
| Provider accepted and returned post ID | Persist receipt; do not send again even if verification fails |
| Worker crashes after provider response but before DB commit | Treat existing sending intent as ambiguous; resolve with authorized read-back or owner review |

Use exponential backoff with jitter for safe retries (suggested three attempts, capped delay); respect expiry and campaign cancellation. Store sanitized error categories and request IDs, not secrets or full provider payloads containing personal data. For ambiguous outcomes, attempt only authorized reconciliation; if impossible, show the user the exact pending content and ask them to check their LinkedIn activity. A manual resend requires explicit duplicate-risk confirmation after review.

### 7.4 Simple autonomous bot, not an expensive swarm

Implement an auditable pipeline: select eligible approved product → select content angle/template → generate structured copy (optional AI) → validate → render → preview/approval policy → schedule → publish → record evidence. AI proposes content; deterministic application code decides whether it is authorized to send. The model cannot change account bindings, spend money, modify campaign authorization or execute arbitrary tools. Treat product descriptions, uploaded files and model outputs as untrusted data. Do not let text inside an asset or generated response override system rules.

Initial content rotation: educational insight, product benefit, practical tip, problem/solution, book feature, approved factual offer, professional call to action. Skip near-identical posts using normalized caption hash and a recent-history similarity check. Never fabricate testimonials, earnings, guarantees, reviews, scarcity, credentials or product prices. If essential facts are missing, use a safe approved template or stop for review. Do not invent quotes from books. Keep an owner-visible history of the model, template and content revision used.

## 8. Content and media pipeline

### 8.1 Brand kit and real product onboarding

Provide editable brand name, logo, colors, audience, tone, spelling preferences, forbidden claims, CTA and verified product URLs. The Money Mechanics workspace should start with a configurable name only. Do not embed live credentials, an inferred checkout URL or unverified prices in the codebase.

Owner checklist: upload authorized MMM/book covers, product names, accurate descriptions, approved offer terms, optional price/currency, current Selar checkout/product links, optional author website and promotional assets. Keep brand data workspace-scoped. Accept HTTPS purchase links; do not fetch arbitrary user URLs from the server unless protected against SSRF. Preview the visible URL and require confirmation before using it in automated campaigns.

### 8.2 AI generation

Provide an adapter for an owner-configured AI provider (e.g. an existing API key or local OpenAI-compatible endpoint, if supported) plus a no-model deterministic template path. Do not ship a secret, rely on an interactive Claude subscription as an inference API, or turn on a paid fallback. If user-supplied provider settings allow a custom URL, restrict it to administrator-controlled configuration with network protections; reject unsafe arbitrary destinations in a hosted multi-user environment.

Example structured model output (validate with Zod or equivalent):

```json
{
  "caption": "Professional, factual marketing copy",
  "hashtags": ["#BusinessEducation"],
  "headline": "Short graphic headline",
  "subheadline": "Approved supporting copy",
  "cta": "Learn more",
  "templateId": "book-spotlight",
  "productId": "selected-approved-product"
}
```

Destination URL, author, workspace, scheduling and spend are controlled by the application, not model output. Validate copy length against current provider limits, sanitize markup, preserve readable line breaks, limit hashtag repetition and prevent duplicate URLs. Provide regenerate/edit/save, preview and a manual composer. Use a professional business tone by default, not generic hype. Cap output tokens and generation attempts. Show the user which provider is configured and whether generation has an associated cost.

### 8.3 Graphics

Implement at least three reusable designs: book spotlight (cover + title + CTA), educational tip (headline + supporting text), and professional product offer (verified benefit + CTA). Render with Sharp and safe internally generated SVG or another deterministic layout approach. Do not interpret arbitrary uploaded SVG/HTML as trusted. Escape all inserted text; use licensed fonts, explicit text wrapping, alignment, crop/fit, contrast and overflow checks. If content is too long, ask for shorter text or automatically generate a validated shorter version. Do not distort book covers. Suggested output 1080×1080 and optional 1200×627; verify current platform constraints before publishing. Store rendered output with content hash, dimensions, MIME and template version. Preview the actual output that will be uploaded.

### 8.4 Video

First support uploading and publishing an existing professional video. Validate source bytes via ffprobe and a bounded decoder where appropriate; reject unsupported media with a clear reason. Normalize only when necessary to a LinkedIn-supported MP4 profile verified against current docs (typically H.264 video, AAC audio, compatible pixel format). Keep aspect ratio, handle rotation, avoid clipping and avoid unnecessary re-encoding. Verify playback, dimensions, duration and file size before upload. Use direct process argument arrays, not shell interpolation. Restrict worker filesystem access, network access for rendering, CPU, memory, duration and temporary disk usage; clean up temporary files.

If core publishing is ready, implement a lightweight 15–30 second motion-graphics video generator: 3–5 scenes, book/product image, headline, short benefits, CTA, subtle transitions, optional user-owned licensed audio. CPU-first FFmpeg with a small fixed template set; no dedicated GPU requirement, celebrity voice cloning or paid image/video API required. This is a basic template renderer, not HeyGen-level presenter generation. Do not advertise advanced commercial generation as complete. Test visual frames at scene transitions, opening, midpoint and end, audio if present, and no clipped text. Default to no music unless the owner supplies authorized audio.

### 8.5 Asset handling and security

Suggested application limits: images up to 10 MB, videos up to 100 MB for initial deployment, configurable lower where hosting/provider constraints require it. Validate both extension and actual MIME/magic bytes; reject malformed or oversized files before expensive processing. Use randomized storage keys, filename sanitization, private storage and quotas; no executable uploads. Avoid persistent copies of transient provider upload URLs/tokens. Delete temporary outputs and support deleting unused assets while preserving necessary publication audit records according to retention settings and platform policies.

## 9. Hosting, mobile access, cost policy and operations

### 9.1 Execution modes

| Mode | Who pays for resources? | Works with phone/laptop off? |
|---|---|---|
| Local on owner's computer | Owner's device and internet | No, unless another always-on host runs it |
| Owner-funded self-hosted server | Owner | Yes, while server, worker, network and credentials are healthy |
| Future TorchCo-managed premium hosting | Paying subscriber / approved business budget | Yes, under service conditions; not required for P1 |

Mobile is a responsive web interface to the app and its worker. Android/iOS browsers should be able to connect LinkedIn, manage content, schedule, check proof and pause. Do not rely on background execution of a closed mobile browser or app. Laptop and phone being off does not stop a properly hosted worker. A local-only P1 cannot satisfy the devices-off acceptance test.

Free/community operation must incur zero direct TorchCo-funded per-user compute, inference, storage, hosted worker and third-party API usage. Local/self-hosted mode must work with manual or deterministic templates and user resources. A cloud hosting subscription or free-tier provider with limits is not automatically free forever; disclose real cost and limitations. No automatic escalation to paid services. Do not create a hosted account, provision billable infrastructure or commit the owner to charges without authorization. Owner pays ad platforms directly in later versions; P1 contains no paid advertising execution.

### 9.2 Deployment deliverables

Create a tested Docker Compose deployment for web, worker and PostgreSQL with durable volumes and a documented HTTPS reverse proxy. Alternatively provide equivalent owner-approved hosting with one always-on app and worker and a persistent database. No sleeping worker tier for reliable scheduled publication. On startup validate configuration, run controlled migrations, refuse insecure production mode and expose health/readiness. Use restart policies, graceful shutdown, least privilege and no public database port. Protect setup/admin routes. Document a small initial CPU-only host as a sizing starting point, e.g. 2 vCPU/4 GB RAM for light use; measure actual rendering and upgrade only with authorization. Avoid promising capacity or cloud pricing without testing.

Example `.env.example` (placeholders only):

```dotenv
NODE_ENV=development
APP_BASE_URL=http://localhost:3000
DATABASE_URL=postgresql://<user>:<password>@<host>:5432/<db>
SESSION_SECRET=<generate-locally>
TOKEN_ENCRYPTION_KEY=<generate-32-byte-key-encoded-as-documented>
LINKEDIN_CLIENT_ID=
LINKEDIN_CLIENT_SECRET=
LINKEDIN_REDIRECT_URI=<exact-configured-callback>
LINKEDIN_API_MODE=<validated-mode>
LINKEDIN_API_VERSION=<if-required>
ASSET_ROOT=/data/assets
APP_DEFAULT_TIMEZONE=Africa/Lagos
AI_PROVIDER=none
AI_BASE_URL=
AI_MODEL=
AI_API_KEY=
ALLOW_LIVE_PUBLISH=false
ALLOW_MOCK_PROVIDER=false
```

Choose exact variable names consistent with code. Production must require valid HTTPS URL, secure sessions, explicit live publish configuration AND per-account/campaign authorization. Local tests use isolated DB and fake credentials only; real tests use separate test configuration and explicit owner permission. Do not accidentally use production tokens in CI. Generate secrets locally and keep `.env`, database dumps, media, tokens and keys out of Git. `.env.example` and setup docs must be sufficient to configure the app safely.

### 9.3 Operational health and recovery

In-app notifications: connected account needs attention, successful provider receipt, ambiguous delivery, failed rendering, missed schedule, worker offline. Optional email notifications only with owner-configured provider and verified address; no hidden external dependency. Worker heartbeat default every 30 seconds and offline threshold 2 minutes; tune after tests. Structured logs with correlation IDs, log rotation, metrics for queue lag, retries, render duration and last success. Provide a simple backup command, encrypted backup storage under owner control, restore runbook and one tested restore to an isolated environment. Backups must include assets and a secure independent method to recover the encryption key; never put plaintext secrets into ordinary backup files. Document retention, deletion and key rotation.

## 10. Security and responsible publishing requirements

- Authenticated owner setup with no default password or public self-registration in personal MVP. Use maintained session/auth library, secure HttpOnly/SameSite cookies, password hashing if applicable, rate limiting and secure logout. Avoid implementing cryptographic primitives manually.
- Enforce workspace/account ownership server-side for every object including assets, schedules, generation and evidence. Test IDOR/cross-workspace access with two workspaces. Never trust `workspaceId`, `role`, `author` or `approved` directly from the browser.
- Encrypt OAuth tokens with authenticated encryption (e.g. AES-256-GCM with unique nonces and versioned keys via established crypto libraries), TLS in transit, restricted service access and redaction. Never return tokens to the frontend. Store user-configured AI keys securely and never pass them to the model in prompts.
- Protect OAuth state, session CSRF, output escaping, input schema validation, SQL injection and file upload paths. Block SSRF from user-controlled URLs and media renderers. Use restrictive security headers and a reviewed CSP compatible with the app. No untrusted scripts or shell interpolation.
- Minimize platform data collection and comply with LinkedIn developer agreements, user consent, retention and deletion requirements. Include privacy/data deletion documentation and UI actions to disconnect and delete workspace data. Deleting a local record does not delete a live LinkedIn post; do not claim otherwise.
- No scraping, fake engagement, mass unsolicited messaging, impersonation or rate-limit circumvention. Respect provider policy and AI/content rights. Do not automatically make financial or medical claims or promote misleading offers. Owner confirms asset rights.
- Keep every public send attributable to a recorded approval or a narrowly bounded recurring publishing authorization. No autonomous changes to spending, identities, pricing, URLs or posting frequency. No paid advertisements in MVP.
- Scan source and commit diff for secrets, run dependency audits, assess known critical/high-risk issues and document unresolved findings. Never claim security is perfect because automated tests passed.

## 11. Development sequence — accelerated delivery plan

These are ordered engineering work packages, not guaranteed calendar promises. Run independent UI and worker/test tasks in parallel only when doing so will not create conflicts; use isolated worktrees/branches when supported. Integrate and test each slice before moving on. Timebox dependency experiments; choose the simpler verified path if a repo is incompatible.

| Target | Build work | Exit evidence |
|---|---|---|
| Day 1 / foundation | Inspect repo, choose stack, create schema/migrations, owner login, responsive shell, workspace & settings, provider adapter contract; begin LinkedIn app setup immediately | Local boot, migration, login, mobile/desktop screen, actual owner action checklist |
| Day 2 / account & text | OAuth state/identity, binding confirmation, scopes, encryption, text composer, real adapter and mock tests | Actual intended account connected if credentials supplied; approved real text test receipt if authorized |
| Day 3 / content & image | Product and asset library, Sharp templates, AI/manual composer, image upload and provider readiness, actual preview | Approved book graphic generated and verified; actual image post receipt where permitted |
| Day 4 / automation | Durable scheduler, calendar, occurrence keys, worker, pause/resume, retries and ambiguity handling | Restart/duplicate tests, scheduled publishing integration, account mismatch blocked |
| Day 5 / mobile & server | HTTPS deployment to authorized host, worker heartbeat, storage, uploaded video validation and posting, responsive refinements | Phone workflow, persistent jobs, supported video test, devices-off test if hosted |
| Day 6–7 / hardening | End-to-end tests, backups, permissions, logging, documentation, real pilot cutover; lightweight video template if core passed | Release-candidate checklist and honest PASS/FAIL/BLOCKED report |
| Following live pilot | Seven scheduled days, reconcile real receipts, verify no duplicates and no wrong-account publication | Owner-approved live soak report; assess Metricool cutover |

If credentials are not ready, keep building a functioning local flow against the test adapter. Label it explicitly as mock. Deliver the real OAuth setup steps and a blocked live-test checklist. If LinkedIn supports text but not media for the authorized application, release only the proven subset and show the limitation; do not misrepresent it as the full P1. If deployment is not authorized, provide local instructions and mark devices-off operation as unverified. Do not defer security or account binding to make a deadline.

## 12. Test plan and acceptance criteria

### 12.1 Automated tests

| Test ID | Required scenario | Expected result |
|---|---|---|
| T01 | Unauthorized request / wrong workspace | 401/403 or safe 404; no data leak |
| T02 | OAuth state mismatch, replay, expired callback | Rejected; no token/account stored |
| T03 | Correct account confirmed; reconnect wrong account | Correct identity bound; mismatch blocks and pauses; no silent switch |
| T04 | Missing scope / expired token | No send; actionable status |
| T05 | Draft revision edited after approval | Approval invalidated; stale job cannot send |
| T06 | Two scheduler processes / duplicate queue delivery | One logical occurrence, no duplicate external create |
| T07 | Restart during pending work | Durable recovery; no lost eligible schedule |
| T08 | Timeout after potential provider acceptance / crash after send | Needs reconciliation; no blind retry |
| T09 | Safe pre-send failure and 429 | Bounded safe retry with provider guidance |
| T10 | Pause/cancel before send | No public send; in-flight warning if applicable |
| T11 | Local timezone and DST boundaries | Correct UTC occurrence; no unintended double slot |
| T12 | Missed schedule beyond grace | Mark missed; no backlog flood |
| T13 | Content generation with no model and malformed AI output | Template fallback or controlled error, never false facts |
| T14 | Asset isolation, malicious upload, oversized input | Blocked safely; no path traversal or private access |
| T15 | Long graphic copy and varied book covers | No clipped text/cover distortion or clear validation error |
| T16 | Video probe/transcode with malformed/valid media | Invalid rejected; valid preview playable |
| T17 | Provider media processing not ready | No post create until ready |
| T18 | Provider success with post ID / missing permalink | Correct receipt; honest evidence level |
| T19 | Mock provider in production | Refuses startup/use |
| T20 | Mobile widths 320/390/768px; desktop 1440px | No essential control overflow; keyboard and touch usable |
| T21 | Secret/log redaction and production config | No tokens exposed; insecure config rejected |
| T22 | Backup and restore in isolated environment | Schedules/assets restored; production sends disabled in restore test |
| T23 | Free/self-hosted mode, no API key | Manual/template path works; no paid API calls |
| T24 | Actual operational dashboard counts | Counts match DB; no fake analytics |
| T25 | Campaign policy altered / unauthorized price/link | Reauthorization required; no unexpected send |
| T26 | Worker offline and restored | UI shows health and correct recovery |

Run tests against a real local PostgreSQL database for locking, migrations and queue reliability; mock external API responses deterministically and label tests. Include concurrency/fault-injection tests. CI must run lint, typecheck, unit/integration, build, and key E2E paths. Use screenshot comparisons as supplementary visual checks, not functional proof. Record command output and test totals. Do not invent passing results.

### 12.2 Live owner acceptance (do not run public writes without approval)

Use the actual approved LinkedIn profile, owner-controlled product facts, media and URL. The owner must explicitly authorize the first public test post(s) or a specific bounded schedule. Confirm account display and stable binding with the owner. Do not request passwords; do not publish fabricated dummy offers publicly. Do not post a duplicate while existing Metricool automation remains scheduled.

| Gate | Evidence required |
|---|---|
| L01 | Correct intended LinkedIn profile connected and confirmed; real scope/expiry visible |
| L02 | One real authorized text publication; provider receipt and owner/read-back verification |
| L03 | One real authorized book-image publication; actual rendered preview matches intended asset; open the live post and check layout/URL |
| L04 | One real authorized uploaded-video publication; preview and published video playable; supported media state verified |
| L05 | Recurring campaign scheduled at 09:00 Africa/Lagos or owner's chosen time; exact expected UTC and account shown |
| L06 | Hosted worker publishes when phone and laptop are off; server-side evidence confirms execution |
| L07 | Owner can pause/reconnect/inspect history from Android or iPhone browser |
| L08 | Seven consecutive expected live daily occurrences publish successfully, without duplicates or wrong account; owner verifies visibility through read-back or direct review |
| L09 | No unauthorized spend and no provider API/model charge billed to TorchCo free tier; deployment/usage costs disclosed |
| L10 | Backup/restore, credential expiry handling and worker restart demonstrated safely |

For L08, agree a timing tolerance before pilot (proposed dispatch within five minutes of scheduled time, excluding documented provider delays). Capture intended time, actual accepted time, post ID, account and evidence for each day. Do not imply a seven-day run occurred before time elapsed. If LinkedIn read scopes are absent, distinguish provider receipt from owner-confirmed publication. Avoid scheduling all test types on the same day unless the owner explicitly authorizes that frequency. Owner should independently check visible LinkedIn activity from the correct profile. After the pilot, stop or adjust Metricool schedules only at owner's direction to prevent overlap.

### 12.3 Definition of done

**First live slice:** L01–L02 proven, with real account binding and a safe publication receipt. **P1 release candidate:** F01–F14 implemented and relevant automated tests passing; live gaps are labeled explicitly; template-video generation and analytics may be deferred as stated. **Verified personal-use replacement:** L01–L10 completed for the owner's agreed LinkedIn workflow, including real media support and seven-day soak. It is not a complete Metricool replacement across all platforms. Any failed or blocked mandatory criterion means the corresponding milestone is not complete.

## 13. Owner inputs and first-day unblock checklist

Only the following genuinely external items should block their respective live milestones:

1. Project repository/location and access, if not already available in Claude Code.
2. LinkedIn developer app with authorized redirect URI and required publishing/OIDC products; client ID/secret via protected local environment; owner completes OAuth and confirms correct profile.
3. Approved MMM/book descriptions, actual product/checkout URLs, cover images, optional videos and rights confirmation. Confirm whether the first workspace markets books, the masterclass or both; no invented link or offer.
4. Optional AI provider key/local model configuration; not needed for deterministic template publishing.
5. Owner-authorized server and DNS/HTTPS setup for always-on operation; agreed cost ceiling. No automatic purchase or use of a sleeping free service as if it were reliable.
6. Explicit approval to make the first real public LinkedIn test and then a bounded daily schedule; coordinate current Metricool posting to avoid duplicates.

Claude Code should implement everything independent of these inputs first. Surface actual errors or missing credentials without pretending to have accessed the user's LinkedIn, Selar or cloud accounts. Never ask the owner to repeat inputs already present in the repository or confirmed through safe configuration.

## 14. Final deliverables and reporting format

Deliver source code, migrations, seed/dev fixtures without real personal data, tests, lockfile, dependency licence register, deployment files, `.env.example`, user/operations documentation, privacy and deletion behavior, and `BUILD_STATUS.md`. Keep mock screenshots separate from real screenshots. Include exact local commands, how to run the worker, how to configure OAuth, how to deploy from an authorized host, how to connect a phone, how to create the first campaign, and how to recover from an expired token or ambiguous publish.

Use the following progress structure after each usable development session:

```text
Milestone: P0 / P1 / live pilot
Implemented: [specific files and features]
Verification: [commands + actual pass/fail counts]
Live provider evidence: [redacted receipt IDs / verification status or NOT RUN]
UI evidence: [actual local screenshots or NOT RUN]
Dependencies reused: [upstream + version + purpose + licence]
Known limitations: [specific]
External blockers: [owner action and why]
Next highest-priority task: [one vertical slice]
Git: [actual commit SHA / push status; never invented]
```

Do not claim the app has deployed, posted, rendered perfectly, replaced Metricool or completed the soak unless the corresponding evidence exists. Report partial completion plainly.

## 15. Implementation reference sources

Verify current API versions and pinned dependency licences during actual implementation. These official sources were consulted for the specification on 14 December 2026; they do not prove that the owner's developer application has been granted access.

- LinkedIn self-service Share on LinkedIn: https://learn.microsoft.com/linkedin/consumer/integrations/self-serve/share-on-linkedin
- LinkedIn API access and scopes: https://learn.microsoft.com/en-us/linkedin/shared/authentication/getting-access
- LinkedIn OIDC identity: https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/sign-in-with-linkedin-v2
- LinkedIn OAuth authorization code flow: https://learn.microsoft.com/en-us/linkedin/shared/authentication/authorization-code-flow
- LinkedIn conditional programmatic refresh: https://learn.microsoft.com/en-us/linkedin/shared/authentication/programmatic-refresh-tokens
- LinkedIn Posts API (example versioned documentation; select a currently supported version): https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api?view=li-lms-2026-08
- LinkedIn marketing access / analytics permissions: https://learn.microsoft.com/en-us/linkedin/marketing/increasing-access
- Postiz licence: https://github.com/gitroomhq/postiz-app/blob/main/LICENSE
- Graphile Worker: https://github.com/graphile/worker and https://worker.graphile.org/docs
- BullMQ: https://github.com/taskforcesh/bullmq
- Sharp licence: https://github.com/lovell/sharp/blob/main/LICENSE
- shadcn/ui: https://github.com/shadcn-ui/ui
- Remotion licensing: https://www.remotion.dev/docs/license/pricing and https://www.remotion.dev/docs/terms

## 16. Initial Claude Code command prompt

After placing this file and (if available) `ui-references/` in the root of the intended project directory, open a terminal there and start `claude`. Give the following instruction:

> Read TORCH_GROWTH_MVP.md completely, inspect the current repository and all supplied UI references, and implement the first Torch Growth MVP in the specified priority order. Start with the fastest real LinkedIn publishing vertical slice, then complete reliable scheduling, actual media preview, mobile access and the authorized always-on worker. Reuse multiple compatible upstream repositories and packages; keep a licence and version record. Do not build paid ads or unrelated advanced features yet. Build functional workflows, run tests and fix failures, record verified progress in BUILD_STATUS.md, and continue on unblocked work. Request only essential credentials or owner actions through secure configuration. No fake connections, invented analytics, unsolicited public test posts, unauthorized charges or unverified completion claims. Preserve the black-and-orange design and the zero direct TorchCo-funded free-user computing-cost policy. Treat the first Money Mechanics book/masterclass campaign as the real pilot, not a hard-coded product. Begin by inspecting the project and implementing the first useful slice now.

**End of first MVP specification.**
