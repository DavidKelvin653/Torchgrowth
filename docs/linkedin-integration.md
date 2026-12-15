# LinkedIn integration: capability matrix and verification status

**Important:** the official LinkedIn documentation (learn.microsoft.com) was **not reachable from the build environment** (network policy), so endpoint shapes below are implemented from the documented REST API as understood at implementation time and verified only against a **local simulated API** (`tests/integration/linkedin-adapter.test.ts`). They are **not yet verified against real LinkedIn**. Complete the checklist below with the real app before claiming any live capability.

## What the code does

| Step | Endpoint / behaviour | Code |
|---|---|---|
| Authorize | `GET https://www.linkedin.com/oauth/v2/authorization` with `response_type=code`, `client_id`, `redirect_uri`, `state` (random, stored hashed, 10-min, single use, bound to user+workspace+redirect), `nonce`, `scope=openid profile w_member_social` | `providers/linkedin/oauth.ts`, `domain/connections.ts` |
| Token | `POST https://www.linkedin.com/oauth/v2/accessToken` (form: grant_type, code, redirect_uri, client_id, client_secret); server-side only | `exchangeCode` |
| Identity | `id_token` verified with JWKS `https://www.linkedin.com/oauth/openid/jwks` (issuer `https://www.linkedin.com/oauth`, audience = client ID, nonce); cross-checked with `GET https://api.linkedin.com/v2/userinfo` (`sub` must match) | `verifyIdToken`, `fetchUserInfo` |
| Author | `urn:li:person:{sub}`. Never derived from name or email | `personUrn` |
| PKCE | Not used: LinkedIn's standard web (confidential client) flow does not use PKCE; state + nonce + server-side code exchange instead | — |
| Refresh | Programmatic refresh is only for approved partners; if a `refresh_token` is returned it is stored encrypted, but the app does **not** assume it. On expiry: `REAUTH_REQUIRED`, sends blocked, owner reconnects | `authForDispatch` |
| Revoke | `POST https://www.linkedin.com/oauth/v2/revoke` on disconnect (best effort); otherwise manual removal instructions | `revokeToken` |
| Text post | `POST https://api.linkedin.com/rest/posts` headers `LinkedIn-Version: <YYYYMM>`, `X-Restli-Protocol-Version: 2.0.0`; body `{author, commentary, visibility:"PUBLIC", distribution:{feedDistribution:"MAIN_FEED",targetEntities:[],thirdPartyDistributionChannels:[]}, lifecycleState:"PUBLISHED", isReshareDisabledByAuthor:false}`; post ID from `x-restli-id` response header (201) | `adapter.ts` |
| Commentary | "Little text format": reserved chars `\ | { } @ [ ] ( ) < > # * _ ~` backslash-escaped; hashtags as `{hashtag|\#|Tag}`; ≤3000 chars | `providers/linkedin/text.ts` |
| Image | `POST /rest/images?action=initializeUpload` `{initializeUploadRequest:{owner}}` → `value.uploadUrl`, `value.image`; `PUT` bytes; poll `GET /rest/images/{urn}` until `status=AVAILABLE`; post `content.media.id = image URN` | `uploadImage` |
| Video | `POST /rest/videos?action=initializeUpload` `{owner,fileSizeBytes,uploadCaptions:false,uploadThumbnail:false}` → `uploadInstructions[]`, `video`, `uploadToken`; `PUT` each byte range, collect `ETag`s; `POST /rest/videos?action=finalizeUpload` `{video,uploadToken,uploadedPartIds}`; poll until `AVAILABLE` | `uploadVideo` |
| Document (carousel) | `POST /rest/documents?action=initializeUpload` → `value.uploadUrl`, `value.document`; `PUT` PDF; poll `GET /rest/documents/{urn}`; post `content.media = { id, title }` (title required) | `uploadSingle("documents")` |
| Analytics | `GET /rest/memberCreatorPostAnalytics?q=entity&entity=(share:{urn})&queryType={IMPRESSION|MEMBERS_REACHED|REACTION|COMMENT|RESHARE}&aggregation=TOTAL`, sum of `elements[].count`; needs `r_member_postAnalytics` | `fetchPostMetrics` |
| Health check | `GET https://api.linkedin.com/v2/userinfo` with the member token; 401 → reconnect required | `checkConnection` |
| Permalink | Derived as `https://www.linkedin.com/feed/update/{urn}/`, labelled as derived; owner verifies | `derivePermalink` |
| Upload host guard | Upload URLs from responses must be `*.linkedin.com` / `*.licdn.com` over https (SSRF/token-leak guard) | `assertLinkedInUploadUrl` |

## Outcome classification (drives retries)

| Result | Class | Behaviour |
|---|---|---|
| connection refused / DNS failure (nothing sent) | `not_sent` | bounded retry (3, exponential + jitter) |
| 429 | `rate_limited` | retry after `Retry-After` |
| 400/404/409/422 | `validation` | fail, no retry |
| 401 | `auth` | connection → `REAUTH_REQUIRED`, post held |
| 403 | `permission` | `BLOCKED`, explain missing permission |
| timeout / reset after send, 5xx on create, 2xx without post ID | `ambiguous` | `NEEDS_RECONCILIATION`, **never** auto-resent |
| media steps (before create) | network/5xx/429 are safe to retry | no post is created until media is `AVAILABLE` |

## Capability matrix

| Capability | Implemented | Simulated-API tested | Verified on real LinkedIn |
|---|---|---|---|
| OIDC connect + identity binding | yes | fake identity (unit/integration) | **NOT RUN**: needs app credentials |
| Text post | yes | yes | **NOT RUN** |
| Single image post | yes | yes | **NOT RUN** |
| Video post (multi-part) | yes | yes | **NOT RUN**: also depends on the app being granted video API access |
| PDF carousel (document) post | yes | yes | **NOT RUN** |
| Read-back verification | no (needs `r_member_social`, restricted) | — | — |
| Post analytics | yes, only when `r_member_postAnalytics` is granted | yes | **NOT RUN** |
| Token health check | yes | yes | **NOT RUN** |
| Organization page posting | no (out of P1) | — | — |

## Verification checklist (first live session, with owner approval)

1. Connect, confirm the displayed profile and account reference, and check that the granted scopes include `w_member_social`.
2. Check `LINKEDIN_API_VERSION` is currently supported. Watch for a `426`/version error.
3. With `ALLOW_LIVE_PUBLISH=true`, publish **one approved text post**. Record the `x-restli-id`, open the derived link, and mark it owner-verified. Note any escaping differences (hashtags, parentheses).
4. Publish one approved image post and check the layout on LinkedIn.
5. Publish one approved short MP4. If `/rest/videos` returns 403, the app lacks video access: keep video disabled and report it. Text-only is never substituted.
6. Record outcomes here (date, version, receipt IDs redacted), and update this matrix.
