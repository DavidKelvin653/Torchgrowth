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

## Optional: Android app (APK) from the same server
The installable web app above is the supported way to put Torch Growth on an Android phone. If you also want an app file (APK, or an AAB for Google Play), wrap the deployed site in a **Trusted Web Activity** (TWA). It shows the same site full-screen with no browser bar, so nothing is duplicated and every update on the server reaches the app immediately.

1. On a computer with Node.js and a Java JDK 17: `npm i -g @bubblewrap/cli`, then `bubblewrap init --manifest https://torch.example.com/manifest.webmanifest` (it offers to download the Android SDK; package name e.g. `com.yourname.torchgrowth`; it creates a signing key: **keep the key and its password safe**).
2. `bubblewrap build` produces `app-release-signed.apk` (install directly on your phone) and an `.aab` (Google Play).
3. `keytool -list -v -keystore android.keystore` shows the key's **SHA-256 fingerprint**. Put the package name and fingerprint on the server: `ANDROID_TWA_PACKAGE=com.yourname.torchgrowth` and `ANDROID_TWA_CERT_SHA256=AB:CD:…` (several fingerprints comma-separated, e.g. your key plus Google Play's app-signing key), then restart. The server publishes them at `/.well-known/assetlinks.json`, which is how Android verifies the app owns the site (without it the app shows a browser address bar).
4. Copy the APK to the phone and open it (Android asks you to allow installs from that source), or upload the AAB in the Play Console (Google charges a one-time developer registration fee; that is your decision).

Not done in the build environment: no APK was built here, because a TWA must point at your real HTTPS domain, which does not exist until you deploy.

## Meta (Facebook Pages + Instagram)
Facebook Pages and Instagram professional accounts connect through Meta Unified Login (Facebook Login for Business). Set `FACEBOOK_APP_ID`, `FACEBOOK_APP_SECRET`, `FACEBOOK_REDIRECT_URI` (`https://<host>/api/connections/facebook/callback`) and `FACEBOOK_CONFIG_ID`. Dashboard settings and the live-verification checklist are in `docs/meta-unified-login.md`. Keep `ALLOW_LIVE_PUBLISH=false` until live publishing is authorised.

## Upgrades
`git pull && docker compose up -d --build`. Migrations run automatically (transactional, advisory-locked). The worker drains in-flight jobs on SIGTERM (60 s grace). A send interrupted by a hard kill becomes `NEEDS_RECONCILIATION`; it is never resent blindly.

## Not verified in the build environment
No Docker daemon was available while building, so the image and Compose file are **untested**. The same commands (`pnpm build`, `pnpm start`, worker via `node --import tsx`) were verified directly on the host. Run `docker compose up --build` on the target server and check health before relying on it.
