# Mail & WhatsApp (Torch Mail, Torch WhatsApp, Torch Support)

**Status: complete in SIMULATION. Live sending is built but locked and has never been exercised against a real provider.**

## What works today (simulation, no cost)
- Channel onboarding (sender, postal address, DNS records for SPF/DKIM/DMARC with simulated verification; WhatsApp business number).
- Templates with variables (`{{first_name|there}}`, `{{name}}`, `{{company}}`, `{{brand}}`); email templates approved by the owner, WhatsApp
  templates through a *simulated* review (Meta reviews real ones).
- Campaigns (owner approval, scheduling, pause/cancel), sequences (sign-up, tag added, became customer, inactive N days; owner activates).
- Every message is checked when it is sent: channel ready, emergency stop off, consent for the purpose (marketing vs service), not suppressed,
  weekly marketing cap per person, quiet hours (21:00–08:00 brand time), daily channel limit.
- Marketing email carries the postal address, a visible unsubscribe link and RFC 8058 one-click `List-Unsubscribe` headers.
  `/u/<token>` asks for confirmation (GET) and unsubscribes on POST; WhatsApp `STOP`/`UNSUBSCRIBE` opts out immediately.
- Click tracking through `/m/<token>/<n>` (no IP stored). **No open-tracking pixel**: open rates are not measured.
- Unified inbox (email + WhatsApp), WhatsApp 24-hour service window, replies, human handover (notification), support tickets.
- Analytics per campaign: sent, delivered, bounced, complaints, clicks, unsubscribes, held-back reasons.

### What the simulator does and does not do
It never contacts any service. Delivery outcomes are decided only by the test address: an email local part containing `bounce` bounces
(and is suppressed), `complaint` complains (suppressed, consent withdrawn), WhatsApp numbers ending `0000` fail; everything else is
"delivered". It never invents opens, reads or clicks: clicks and unsubscribes are counted only when someone really uses the links in
*Mail & WhatsApp → Simulator*. Reports from simulated sends are labelled **SIMULATED**.

## Going live (not done; needs your decision and possibly costs)
1. Choose a provider: **Resend** or **Postmark** for email; **WhatsApp Cloud API** (Meta) for WhatsApp (business verification, a dedicated
   number, approved templates; Meta charges per conversation/template category).
2. Server: set `MESSAGING_LIVE_ENABLED=true` (off by default).
3. In *Channels*, select the provider, enter the API key/access token and webhook secret (stored encrypted), verify your domain at the
   provider, then press **Authorize live sending** for that channel.
4. Webhooks: email `POST /api/webhooks/email/<channel id>` (Postmark: Basic auth `<channel id>:<webhook secret>`; Resend: Svix signature
   with your `whsec_…` secret); WhatsApp `GET/POST /api/webhooks/whatsapp/<channel id>` (verify token shown in Channels; app secret signs
   `X-Hub-Signature-256`).
5. Send a small test campaign to your own addresses first. Live request formats follow each provider's public API documentation and are
   covered by tests against a local fake server only.

Not built yet: live WhatsApp template submission/sync (submit in WhatsApp Manager), provider-side domain verification checks, inbound
email parsing for live providers (inbound email is simulated; WhatsApp inbound works through the webhook).
