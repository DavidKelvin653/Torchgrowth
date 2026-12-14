# LinkedIn developer app setup (owner action)

Torch Growth uses official OAuth only. It never asks for your LinkedIn password.

1. Sign in at the LinkedIn Developer Portal (developer.linkedin.com) as the person who will own the app. Create an app. LinkedIn requires the app to be associated with a LinkedIn Page you administer (for example, a Money Mechanics or TorchCo page). Complete any verification it asks for.
2. **Products** tab: request
   - *Sign In with LinkedIn using OpenID Connect* (gives `openid profile`, optionally `email`)
   - *Share on LinkedIn* (gives `w_member_social`, needed to post to your personal profile)
3. **Auth** tab:
   - Add the exact redirect URL: `https://<your-domain>/api/connections/linkedin/callback`. For local development: `http://localhost:3000/api/connections/linkedin/callback`. It must match `LINKEDIN_REDIRECT_URI` character for character.
   - Copy the Client ID and Client Secret into the server's `.env` (never into chat, Git or screenshots).
   - Confirm the listed OAuth 2.0 scopes include `openid`, `profile`, `w_member_social`.
4. Set `LINKEDIN_API_VERSION` to a currently supported `YYYYMM` version from LinkedIn's API versioning page (versions are retired roughly a year after release).
5. Restart web + worker. In the app: **Connected Accounts → Connect LinkedIn profile**, sign in as the intended person, approve, then **confirm** the profile shown is the one this workspace should publish to.
6. Live sends additionally need `ALLOW_LIVE_PUBLISH=true` on the server. Leave it `false` until you are ready to make the first approved public test post.

Before the first live post, work through the verification checklist in `docs/linkedin-integration.md`.

## Removing access
Disconnect in the app (tokens are deleted and revocation is attempted). You can also remove the app at LinkedIn: **Settings & Privacy → Data privacy → Permitted services**.
