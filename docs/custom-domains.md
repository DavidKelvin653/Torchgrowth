# Custom domains for websites

**Status: tested with simulated DNS and on the production build using a local hostname. Not yet tried with a real domain, real DNS or a real certificate.**

## Connecting one
1. **Workspace > Websites > your website > Your own domain:** add the domain. Torch does not sell domains.
2. **Prove ownership:** add the TXT record shown (`_torch.<domain>` = `torch-site=…`) and leave it in place.
3. **Point it at the server:**
   - *Railway:* add the same domain to the **web** service (Settings > Networking) and add the records Railway shows. Railway creates the certificate. Plans may limit the number of domains: check yours first. Leave `CUSTOM_DOMAIN_TARGET` empty.
   - *Your own server:* set `CUSTOM_DOMAIN_TARGET` to the server's hostname, and let the proxy request certificates for proven domains only:
     ```
     { on_demand_tls { ask http://127.0.0.1:3000/api/public/domain-check } }
     https:// {
       tls { on_demand }
       reverse_proxy 127.0.0.1:3000
       request_body { max_size 110MB }
     }
     ```
     This Caddy example has not been run here.
4. **Check now.** Torch also checks new domains hourly for 7 days and working ones daily (the worker must be running).

When you disconnect a domain, also remove it at the host. Until then it shows a neutral "Website unavailable" page.

## How it works
- `src/proxy.ts` looks up the hostname (`src/lib/domain-routing.ts`, cached 20 seconds). **Refused by default:** Torch appears only at the hostnames in `APP_BASE_URL`, the `*_REDIRECT_URI` settings and `APP_EXTRA_HOSTS`. Unknown, unverified, expired and disconnected names get a neutral page. A connected domain reaches only its own website, that brand's live images and its own forms. Torch's session cookie is never passed on. The Torch app, sign-in and API answer 404/405 there.
- `src/domain/domains.ts`: `pending` → `verified` (TXT seen) → `active` (https reaches this server). The first active domain becomes the main address: other domains redirect to it, and canonical links and the sitemap use it.
- A main address that is unreachable for 24 hours steps back and another working domain takes over. If the database cannot be reached, an address answers "try again", never Torch.
- Adding a name reserves nothing. Only proof through DNS does. If a domain is sold, the new owner's record takes it over once the old record is gone.
- A failed DNS lookup never disconnects a domain. A record that is really missing does, after 7 days, with a notification.
- The https check uses the guarded client (`src/lib/safe-http.ts`): no private addresses, no redirects.
- **Do not add the exact path `/api/assets` to the proxy matcher** (`authed()` checks its hostname instead). Next.js silently cuts proxied request bodies at 10 MB, which would damage video uploads.
