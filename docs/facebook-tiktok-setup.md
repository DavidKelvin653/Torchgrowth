# Facebook Pages and TikTok setup (owner)

Status: implemented from the official documentation (Meta Pages API, Video API, Facebook Login; TikTok for Developers
Content Posting API, Login Kit, OAuth v2, Display API), fetched 17 Dec 2026, and tested against **simulated** APIs only.
Not yet verified with real accounts.

## Facebook Pages
**Needs:** a Meta app with Facebook Login; redirect URL `https://<your-domain>/api/connections/facebook/callback`;
permissions `pages_show_list`, `pages_manage_posts`, `pages_read_engagement`, `read_insights` (App Review and business
verification before other people's Pages can connect); `FACEBOOK_APP_ID`, `FACEBOOK_APP_SECRET`, `FACEBOOK_REDIRECT_URI`.
Images and videos need a public HTTPS `APP_BASE_URL` (Meta downloads them from a signed link that expires within an hour).

**How it works:** Login → code exchange → long-lived user token (`fb_exchange_token`) → `/me/accounts`. Only Pages where you
have the `CREATE_CONTENT` task are offered; with several you choose one (the choice is single-use and expires after 15 min;
the Page tokens are stored encrypted). Page tokens derived from a long-lived user token do not expire; if Facebook revokes one,
the account is marked *Reconnect required*.
Publishing: text `POST /{page}/feed`, image `POST /{page}/photos` (`url`), video `POST graph-video /{page}/videos` (`file_url`),
then read-back of `permalink_url`. A lost response to a text post is checked against the Page's latest posts (found = recorded,
not found = *Needs reconciliation*, never resent automatically). Facebook's duplicate-post rejection (code 506) is reported.
Metrics: reactions, comments, shares and `post_total_media_view_unique` (unique viewers; Meta deprecated post impressions in 2025).

## TikTok
**Needs:** a TikTok developer app with Login Kit and the Content Posting API (Direct Post and/or Upload); redirect URL
`https://<your-domain>/api/connections/tiktok/callback`; scopes `user.info.basic`, `video.publish`, `video.upload`,
`video.list`; `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET`, `TIKTOK_REDIRECT_URI`.

**TikTok's rules that apply to you:**
- Until the app passes TikTok's Content Posting API audit, every direct post is **private (SELF_ONLY)**, the posting account
  must be private, and at most 5 users can post per 24 hours. Each creator can make roughly 15 API posts per day.
- TikTok does **not** approve tools intended only to upload to accounts you or your team manage. If direct posting is not
  approved, use **Inbox draft** (`video.upload`: TikTok notifies you to finish and post in the app) or **Manual export**
  (download the video, copy the caption, post it yourself, paste the TikTok link back; recorded as owner-verified).
- The posting screen follows TikTok's Content Sharing Guidelines: the creator's nickname and privacy options come from a live
  `creator_info` call; privacy has no default; comment/duet/stitch are off by default and greyed out when the creator disabled
  them; commercial-content disclosure (Your brand / Branded content) with the required labels; branded content cannot be private;
  the Music Usage Confirmation (and Branded Content Policy) declaration; a preview; a processing notice. Torch adds no watermark.

**How it works:** OAuth v2 (access token 2 h, refresh token 180 days and rotated on every refresh; Torch always stores the
new one). Before every post Torch calls `creator_info` again and refuses if your privacy choice is no longer offered, the
video is longer than allowed, or the creator cannot post now. Videos are sent with `FILE_UPLOAD` (one chunk up to 64 MB,
otherwise 10 MB chunks). `PULL_FROM_URL` and photo posts are not used because they need a TikTok-verified domain.
TikTok's int64 post IDs are kept as exact strings. Metrics: Display API Query Videos (views, likes, comments, shares).
