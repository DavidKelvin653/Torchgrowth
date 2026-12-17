# Deployment (owner-authorized host)

A local-only install **cannot** publish while your laptop is off. For "devices off" operation you need an always-on server you control and pay for. Nothing here creates a cloud account or spends money.

## Sizing (starting point, measure before upgrading)
2 vCPU / 4 GB RAM / 40 GB disk, CPU only. Video normalization is the heaviest task (one 1-minute 1080p clip takes tens of seconds of CPU). Do not use "sleeping" free tiers: the worker must stay up.

## Steps (Docker Compose)
1. Install Docker + Compose on the server. Point a DNS record (e.g. `torch.example.com`) at it.
2. `git clone` the repository, then `cp .env.example .env` and fill it in:
   - `APP_BASE_URL=https://torch.example.com`, `LINKEDIN_REDIRECT_URI=https://torch.example.com/api/connections/linkedin/callback`
   - `DATABASE_URL=postgresql://torch:<db password>@db:5432/torch`
   - generate `SESSION_SECRET` (`openssl rand -base64 48`) and `TOKEN_ENCRYPTION_KEY` (`openssl rand -base64 32`). **Store a copy of the encryption key in your password manager**; without it stored tokens are unrecoverable (you would simply reconnect).
   - `ALLOW_MOCK_PROVIDER=false`. Leave `ALLOW_LIVE_PUBLISH=false` until the first approved test.
3. `mkdir secrets && openssl rand -base64 24 > secrets/db_password.txt && chmod 600 secrets/db_password.txt` (use the same password in `DATABASE_URL`).
4. `docker compose up -d --build`, then create the owner: `docker compose exec web pnpm owner:create --email you@example.com`.
5. HTTPS reverse proxy. Example with Caddy on the host (automatic Let's Encrypt):
   ```
   torch.example.com {
     reverse_proxy 127.0.0.1:3000
     request_body { max_size 110MB }
   }
   ```
   The app port is bound to 127.0.0.1 only; Postgres is not published at all.
6. **Install on Android:** open `https://torch.example.com` in Chrome on the phone, sign in, then tap **Install app** in the header (or Chrome menu ⋮ → *Install app*). Torch Growth then opens full-screen from its own icon, with long-press shortcuts (Create post, Calendar, History). Nothing private is stored offline; with no connection it shows an offline screen while the server keeps publishing.
7. Check `https://torch.example.com/api/health/ready` returns `{"status":"ok","database":"ok","worker":"ok"}`.

The app refuses to start in production with http URLs, the mock provider enabled, or a weak session secret.

## Upgrades
`git pull && docker compose up -d --build`. Migrations run automatically (transactional, advisory-locked). The worker drains in-flight jobs on SIGTERM (60 s grace). A send interrupted by a hard kill becomes `NEEDS_RECONCILIATION`; it is never resent blindly.

## Not verified in the build environment
No Docker daemon was available while building, so the image and Compose file are **untested**. The same commands (`pnpm build`, `pnpm start`, worker via `node --import tsx`) were verified directly on the host. Run `docker compose up --build` on the target server and check health before relying on it.
