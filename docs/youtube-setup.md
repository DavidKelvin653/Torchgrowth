# YouTube setup (owner)

Status: implemented against Google's API discovery documents (youtube v3, youtubeAnalytics v2) and tested against a **simulated** API only. Not yet verified with a real channel.

## What you need
1. A Google Cloud project with **YouTube Data API v3** and **YouTube Analytics API** enabled.
2. An OAuth client (Web application) with redirect URL `https://<your-domain>/api/connections/youtube/callback`.
3. OAuth consent screen. Scopes: `youtube.upload`, `youtube.readonly`, `yt-analytics.readonly`. Sensitive/restricted scopes need Google's **OAuth verification** before accounts other than test users can connect.
4. **YouTube API compliance audit**: until your project passes it, videos uploaded through the API are locked to *private*. Torch reads every upload back and warns you when this happens.
5. Server variables: `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET`, `YOUTUBE_REDIRECT_URI`, `YOUTUBE_DAILY_QUOTA` (default 10,000).

## Behaviour
- Resumable upload (8 MiB chunks). A lost final response is resolved by asking the upload session; no duplicate uploads.
- Quota ledger per connection (resets at midnight Pacific Time). Conservative costs: upload 1,600, thumbnail 50, reads 1.
- Shorts: vertical or square, up to 3 minutes; `#Shorts` is added to the description.
- Custom thumbnails need a verified channel; a refusal is a warning, not a failure.
- Metrics: views/likes/comments (Data API) and shares, average view duration/percentage and watch minutes (Analytics API).

## Google Ads (optional, read-only)
Uses the same OAuth client plus `GOOGLE_ADS_DEVELOPER_TOKEN` and `GOOGLE_ADS_REDIRECT_URI`. Torch only calls `googleAds:searchStream` to read spend, clicks, conversions and conversion value for campaign IDs you link in the Boost Centre. It never calls `mutate`, never creates campaigns and never spends money.
