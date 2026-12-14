# Torch Growth

Self-hosted organic LinkedIn publishing for Money Mechanics and other brands: connect the right profile, turn approved product facts into posts and branded graphics, schedule or run recurring campaigns, and keep provider evidence for every post. Paid ads, analytics and other platforms are later phases (see `TORCH_GROWTH_MVP.md`).

## Quick start (local)
Requires Node 22.18+, pnpm 10, PostgreSQL 16, FFmpeg.
```bash
pnpm install
cp .env.example .env              # fill DATABASE_URL, SESSION_SECRET, TOKEN_ENCRYPTION_KEY
pnpm db:migrate
pnpm owner:create --email you@example.com
pnpm dev                          # http://localhost:3000
pnpm worker                       # second terminal: scheduler + publisher
```
With `ALLOW_MOCK_PROVIDER=true` (development only) you can add a clearly labelled MOCK account and run the whole flow without LinkedIn.

## Going live
1. `docs/linkedin-setup.md`: create the LinkedIn app, set credentials and API version.
2. `docs/deployment.md`: always-on HTTPS server (needed for posting while your devices are off).
3. `docs/linkedin-integration.md`: first-live-post verification checklist.
4. `docs/runbook.md`: reconnecting, unknown deliveries, emergency stop, backups.

## Tests
`pnpm lint && pnpm typecheck && pnpm test && pnpm build && pnpm test:e2e`. Tests use an isolated `torch_test` / `torch_e2e` database, fake credentials and the mock provider; LinkedIn adapter tests run against a local simulated API.

## Layout
`src/app` UI + API routes · `src/domain` posts, publish pipeline, campaigns/scheduler, connections · `src/providers` LinkedIn adapter + mock · `src/content` templates, AI adapter, validation · `src/media` graphics, video, storage · `src/worker` always-on worker · `migrations/` SQL · `tests/` unit, integration, e2e · `scripts/` backup/restore.
