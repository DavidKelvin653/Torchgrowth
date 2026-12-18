# Torch Growth 0.4.0 (MVP 4), 18 Dec 2026

Status: **feature-complete for MVP 4, verified against simulated providers only. Not production-ready** until the
real-account checks at the end of this file have been done on a deployed HTTPS server.

## What's new since 0.1.0
- **Platforms:** Facebook Pages and TikTok (OAuth, account selection, studios, publishing, analytics; TikTok creator
  consent, privacy selection and commercial-content disclosure; manual export where direct posting is unavailable).
- **Torch Intelligence Gateway:** model catalogue with capability/cost-aware routing, manual and per-agent model choice,
  fallback, comparison, availability checks; built-in paid models stay off until funding and spending limits exist.
- **Strict enforcement:** per-step atomic AI cost reservations, fail-closed pricing, limits per brand/user/agent/mission/
  campaign/provider, provider suspension on usage overrun, append-only audit log, per-agent daily action limits.
- **Multi-brand:** brand guidelines and audiences, brand-scoped agent context, portfolio overview.
- **Commercial Studio:** scene timeline editor rendered with FFmpeg (no paid service), templates, export presets,
  licensed music, consent-confirmed voiceover, subtitles, translations.
- **Growth Lab:** content experiments judged only by significance tests on real metrics; timing, caption and retention
  insights with sample sizes.
- **Launches:** waiting-list pages with consent-based sign-ups, referrals, self-removal, launch schedules from approved
  facts, launch reports.
- **Campaign Intelligence:** typed conversions, click ids, campaign identifiers, multi-touch attribution models, costs,
  ROAS; verified and estimated figures kept apart.
- **Controlled autonomous publishing:** constrained, expiring, revocable campaign authorizations re-checked at
  preparation and immediately before sending; pause/resume/revoke/emergency stop; no ad spend possible.
- **UI redesign:** new theme, shell, search, launch dashboard, Arena modes and operations rail, Missions with
  data-verified growth tasks, XP and badges (progress only, not perks).
- **Android:** installable web app (unchanged) plus `/.well-known/assetlinks.json` and steps for an optional APK (TWA).

## Verification (this build environment)
lint PASS · typecheck PASS · unit + integration **312/312** (39 files) · production build PASS · Playwright E2E **14/14**
(including overflow checks at 320/390/768/1440 px on every page). AI agents, platforms and renders were exercised with
simulated models and simulated platform APIs, and FFmpeg renders ran for real on this machine.

## Not verified yet (needs your deployed server and real accounts)
- Any real social account: LinkedIn, Facebook, Instagram, YouTube, TikTok OAuth, publishing and analytics.
- Any real AI provider (your own key or a funded built-in model).
- Google Ads read-only sync; signed conversion webhooks from your real site; e-mail delivery (Torch sends none).
- Docker image/Compose (no Docker daemon here); phone install over HTTPS; the optional APK.
- TikTok app audit and Meta App Review, which the platforms require before posting to the public.
