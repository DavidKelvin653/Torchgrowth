# Torch Growth

Master scope: `TORCH_GROWTH_MVP.md`. Progress and verified evidence: `BUILD_STATUS.md`. Licences: `THIRD_PARTY.md`.
LinkedIn endpoint facts are NOT verified against live LinkedIn yet; see `docs/linkedin-integration.md`. YouTube, Instagram, Facebook and TikTok are built from official docs (Facebook Pages + Instagram via Meta Unified Login: `docs/meta-unified-login.md`) and tested only against simulated APIs (`docs/youtube-setup.md`, `docs/instagram-setup.md`, `docs/facebook-tiktok-setup.md`). MVP 3–4 progress: `DEVELOPMENT_HANDOFF.md`. Bots/conversions/boosting: `docs/mvp2-growth.md`.

Navigation, Business DNA, autonomy, proposals, radar, doctor, simulator, briefings and pages: `docs/dream-engine.md`. New pages go in `src/lib/nav-map.ts`.

Invoices, Paystack, reminders, WhatsApp receiving, waiting customers and message costs: `docs/money-and-whatsapp.md`. Product plan: `docs/full-fit-spec.md`.

Commands: `pnpm dev`, `pnpm worker`, `pnpm db:migrate`, `pnpm owner:create --email …`, `pnpm lint`, `pnpm typecheck`, `pnpm test` (needs Postgres DB `torch_test`), `pnpm test:e2e` (needs DB server; set `PW_CHROMIUM_PATH` if Playwright's bundled browser is absent), `pnpm build`.

AI Workforce Builder, own tools and its requirement matrix: `docs/workforce-builder.md`. Workflows (steps, approvals, restarts, what starts them): `docs/workflows.md`; never repeat a change step that was cut off. Plans from plain words and tests of agents: `docs/plain-words.md`; a model proposes, only a person creates and switches on. Orders read from chats, prepared steps and automatic follow-up: `docs/automation.md`. Orders, stock, automatic answers and voice notes: `docs/orders-and-stock.md`. Fashion pack, promised dates, measurements and the Today page: `docs/fashion-pack.md`. Sign-up links, guided set-up, importing lists and what a guest business may not reach: `docs/sign-up.md`. Plans, limits, discounts, automatic payments and the revenue page: `docs/billing.md`. The "Own customers" role and the full download: `docs/access-and-export.md`. Safe repeats, kept drafts and slow phones: `docs/weak-networks.md`. Problems not solved yet: `docs/known-issues.md`; an entry leaves it only when the cause is proven and fixed.

Invariants: never send without approval/authorization (one exception: the five automatic WhatsApp answers the owner switched on, `src/messaging/auto-reply.ts`; do not widen it); never blind-retry ambiguous sends; never fake analytics or receipts; mock provider never in production.
Autonomy is preserved (owner's rule): new business features are extra tools for the agents. Never disable, remove or downgrade an existing agent, tool, autonomy level or background job, whatever the priorities are; `tests/integration/autonomy-preserved.test.ts` holds the baseline, so add to it and never delete from it. No agent confirms a payment, changes a price, gives a discount or issues a refund.
