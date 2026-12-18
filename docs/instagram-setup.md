# Instagram setup (owner)

> **Legacy.** New Meta apps must connect Instagram through Meta Unified Login (Facebook Login for Business): see `docs/meta-unified-login.md`. This standalone Instagram Login flow is kept only for installations that already use it.

Status: implemented against Meta's documentation and tested against a **simulated** Graph API only. Not yet verified with a real Instagram account.

## What it does
- Connects an Instagram **professional** account (Business or Creator) with *Instagram API with Instagram Login* (Business Login for Instagram).
- Publishes images, Reels and carousels (2–20 items) after your approval, through the same gated worker as LinkedIn.
- Reads insights (reach, likes, comments, shares, saves, views, Reel average watch time) and comments (for the Torch Feedback bot). It never replies, likes or follows.

## What you need
1. An Instagram professional account.
2. A Meta developer app with the **Instagram** product → *API setup with Instagram login*. Note the **Instagram App ID** and **App Secret**.
3. Add the redirect URL `https://<your-domain>/api/connections/instagram/callback` under *Business login settings*.
4. Permissions: `instagram_business_basic`, `instagram_business_content_publish`, `instagram_business_manage_insights`, `instagram_business_manage_comments`. Your own account works while the app is in development mode (add it as a tester); other people's accounts need **Meta App Review** (Advanced Access).
5. The app must run on a **public HTTPS address** (`APP_BASE_URL`). Meta downloads each image or video from a signed Torch URL that expires within an hour. Publishing is refused when `APP_BASE_URL` is not public HTTPS.
6. Server variables: `INSTAGRAM_APP_ID`, `INSTAGRAM_APP_SECRET`, `INSTAGRAM_REDIRECT_URI` (and optionally `INSTAGRAM_GRAPH_VERSION`). Set `ALLOW_LIVE_PUBLISH=true` only when you are ready for real posts.

## How publishing works (from Meta's "Publish Content" guide)
1. `GET /{ig-id}/content_publishing_limit`: refuses to start when the 24-hour limit (currently 50 posts) is used up.
2. `POST /{ig-id}/media` with `image_url` / `video_url` (+ `media_type=REELS`, or `is_carousel_item=true`, then `media_type=CAROUSEL` + `children`).
3. `GET /{container}?fields=status_code` until `FINISHED` (once a minute, up to 5 minutes, as Meta recommends). `ERROR`/`EXPIRED` fail the post; nothing is published.
4. `POST /{ig-id}/media_publish` with `creation_id`: the only step that can create a post. If its response is lost, Torch asks the container: `FINISHED` means nothing was posted (safe to retry); `PUBLISHED` or unknown means **Needs reconciliation**, never a blind resend.
5. `GET /{media-id}?fields=id,permalink,...`: read-back; evidence is recorded as *read-back verified*.

Tokens: the short-lived token is exchanged for a 60-day long-lived token (`ig_exchange_token`) and refreshed automatically within 7 days of expiry (`ig_refresh_token`). If refresh fails after expiry the account is marked *Reconnect required*.

## Content rules enforced before approval
JPEG images between 4:5 and 1.91:1, up to 8 MB (Torch converts PNG/WebP to JPEG when Meta fetches them); Reels 3 s – 15 min, up to 300 MB; captions up to 2,200 characters, 30 hashtags, 20 @mentions; alt text only on images; links in captions are plain text (not clickable).

## Not included
Stories, trial Reels, collaborators, user tags, location tags, branded content, resumable uploads (they need Facebook Login for Business), and Meta ads (see `docs/mvp2-growth.md`).
