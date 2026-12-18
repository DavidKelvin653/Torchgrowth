# Meta Unified Login (Facebook Pages + Instagram)

Torch Growth connects **Facebook Pages** and **Instagram professional accounts** through one Meta login: **Facebook Login for Business** with a configuration (Meta's Unified Login). The standalone Instagram Login provider is legacy: new Meta apps must use this flow.

**Status:**
- **Built:** the full flow is in place.
- **Mocked tests only:** it is tested only against a simulated Graph API (`tests/integration/meta-unified-login.test.ts`).
- **Not live-verified:** nothing has been tested against live Meta yet.
- **Live publishing stays off** (`ALLOW_LIVE_PUBLISH=false`).

Sources (read 18 Dec 2026): Meta docs "Facebook Login for Business", "Instagram API with Facebook Login: Get started", "Access Tokens", "Pages API: Getting started", "Instagram Platform: Comment moderation", "Publish content".

## How the flow works
1. **Owner starts the login.** The owner clicks **Connect Facebook** or **Connect Instagram** in *Connected Accounts* (both use the same login). Torch creates a one-time `state`, stores only its hash, and binds it to the user, brand, platform and redirect URI. It expires after 10 minutes.
2. **Torch opens Meta's login dialog.** The dialog is `https://www.facebook.com/v27.0/dialog/oauth` with these parameters:
   - `client_id`
   - `redirect_uri`
   - `state`
   - `config_id=FACEBOOK_CONFIG_ID`
   - `response_type=code`
   - `override_default_response_type=true`

   There is no `scope` parameter: the configuration decides the permissions and assets. Meta requires the authorization-code grant for **system-user-token** configurations.
3. **Meta sends the owner back to Torch.** The callback checks and consumes the `state`, then exchanges the code server-side at `GET /oauth/access_token`.
4. **Torch inspects the token.** It calls `GET /debug_token` with the app token. This confirms the token is valid, belongs to this app, and shows its expiry and granted permissions.
   - **System-user token:** `expires_at=0`, kept as it is.
   - **User token:** short-lived, so Torch exchanges it for a long-lived token (`fb_exchange_token`).
5. **Torch discovers the accounts.** `GET /me/accounts` returns each Page's ID, name, Page token, tasks and its `instagram_business_account`.
   - Instagram accounts granted in the dialog without a reachable Page are looked up directly. Their IDs come from `granular_scopes` in the token check.
   - Pages where the login cannot create content are not offered.
6. **The owner chooses accounts.** The owner ticks which Pages and Instagram accounts this brand should use.
   - Candidates and their tokens are stored **encrypted** for at most 15 minutes and can be used once.
   - The browser receives only names, pictures and IDs.
   - Any permission that wasn't granted is listed on this screen.
7. **Each chosen account becomes its own connection**, unconfirmed at first.
   - **Facebook Page:** `facebook:page:<id>`, using the Page token.
   - **Instagram account:** `instagram:fb:<id>`, using the linked Page's token. Calls go to `graph.facebook.com`.
   - Nothing can publish until the owner confirms the account.

## Security
- **Encrypted storage.** Tokens are encrypted at rest (AES-GCM with a per-row context) and are never sent to the browser.
- **App secret.** It never leaves the server.
- **Redacted errors.** Error messages from Meta have token-like strings and the app secret removed before they are logged or shown. Callback failures log only an error code.
- **App secret proof.** Every user, Page and system-user Graph call carries `appsecret_proof` (HMAC-SHA256 of the token with the app secret). This also works when *Require app secret* is enabled.
- **Expiry and revocation.**
  - Graph error `190`, or `debug_token` reporting `is_valid=false`, marks the connection **Reconnect required** and pauses its use.
  - Expired tokens are never used.
  - Reconnecting an account refreshes exactly that account. If the new login doesn't include it, the reconnect is refused.
- **Disconnect.** It deletes the stored token in Torch. Meta access is removed by the business:
  - **System-user tokens:** *Business Settings > Integrations > Connected apps*.
  - **User tokens:** *Facebook Settings > Business integrations*.

## What each permission is used for
| Permission | Used for |
|---|---|
| `pages_show_list` | List the Pages shared in the login (`/me/accounts`) |
| `pages_manage_posts` | Publish approved Page posts (`/{page}/feed`, `/photos`, `/videos`) |
| `pages_read_engagement` | Read Page post engagement |
| `read_insights` | Page post insights |
| `instagram_basic` | Find the Instagram account linked to each Page and read its profile |
| `instagram_content_publish` | Publish approved posts (`/{ig}/media`, then `/{ig}/media_publish`), check the publishing limit |
| `instagram_manage_insights` | Media insights (`/{media}/insights`) |
| `instagram_manage_comments` | Read comments (Feedback bot). Reply (`POST /{comment}/replies`) and hide (`POST /{comment}?hide=`) are implemented in the adapter but not yet exposed in the UI; any reply will require owner approval. |

## Meta App Dashboard checklist
1. **App type.** The app is a Business app, or uses a use case with Facebook Login for Business.
2. **Business portfolio.** The app is linked to a business portfolio you fully control.
3. **Redirect URI.** In *Facebook Login for Business > Settings > Client OAuth settings*, set:
   - **Valid OAuth Redirect URIs:** `https://web-production-aac6bf9a.up.railway.app/api/connections/facebook/callback` (exact match, no trailing slash).
   - Turn on **Client OAuth login**, **Web OAuth login** and **Enforce HTTPS**.
   - Leave **Login with the JavaScript SDK** off: Torch does not use it.
4. **Configuration.** In *Facebook Login for Business > Configurations*:
   - **Token type:** *System-user access token*, with *Never* expire (or 60 days).
   - **Assets:** Pages and Instagram accounts.
   - **Permissions:** the eight listed above.
   - Copy its **Configuration ID** into `FACEBOOK_CONFIG_ID`.
5. **Settings > Basic.**
   - **App domains:** `web-production-aac6bf9a.up.railway.app`.
   - Add a **Privacy Policy URL** and **Terms URL**.
   - Add a **User data deletion** instruction URL (Meta requires one; Torch has no public data-deletion page yet, so publish one before App Review).
6. **Settings > Advanced.** Enabling **Require app secret** is recommended; Torch sends `appsecret_proof`.
7. **Products.** Add *Instagram > API setup with Facebook login* (Instagram Graph API).
8. **Testing before App Review.** For system-user tokens, the tester must have a role on the app and full control of the client business portfolio.
9. **App Review / Advanced Access.** Required before businesses outside your portfolio can use the eight permissions, plus *Business Asset User Profile Access* if Meta asks. Standard access works only for people with a role on the app.
10. **Instagram account requirements.** The account must be a Business or Creator account, linked to a Facebook Page included in the login.
11. **Public media URLs.** Instagram and Facebook download media from a public HTTPS URL. `APP_BASE_URL` must be the public `https://` address.

## Host variables (Railway)
| Variable | Value |
|---|---|
| `FACEBOOK_APP_ID` | App ID (Settings > Basic) |
| `FACEBOOK_APP_SECRET` | App secret (secret) |
| `FACEBOOK_REDIRECT_URI` | `https://web-production-aac6bf9a.up.railway.app/api/connections/facebook/callback` |
| `FACEBOOK_CONFIG_ID` | Configuration ID |
| `APP_BASE_URL` | `https://web-production-aac6bf9a.up.railway.app` |
| `FACEBOOK_GRAPH_VERSION` | optional; empty = `v27.0` |
| `ALLOW_LIVE_PUBLISH` | keep `false` until live publishing is authorised |

`INSTAGRAM_APP_ID` / `INSTAGRAM_APP_SECRET` / `INSTAGRAM_REDIRECT_URI` are **not** needed for this flow.

## Live verification checklist (not yet done)
1. **Connect.** Connect, select one Page and one Instagram account, and confirm both.
2. **Test connection.** Run *Test connection* on each. This reads only the Page or Instagram account.
3. **Read data.** Run the Feedback bot, or wait for metrics collection, to read comments and insights.
4. **Publishing (only when authorised).** Set `ALLOW_LIVE_PUBLISH=true` and publish one approved test post. Then set it back.
5. **Record the results** in `BUILD_STATUS.md` as live-verified, with dates.
