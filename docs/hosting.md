# Website hosting, results and limits

Everything is under Workspace → Websites. No paid service is involved.

## Limits for each brand
Defaults come from `HOSTING_MAX_SITES` (5), `HOSTING_STORAGE_MB` (2048) and `HOSTING_BANDWIDTH_MB` (10240 per month). The owner of the
installation can set other limits for one brand at the bottom of the Websites page (`POST /api/hosting`, installation owner only).

| Reached | What happens |
|---|---|
| Websites | New, copied and generated websites are refused. Delete an offline one to make room. |
| Storage | New uploads are refused. Graphics that Torch itself renders still save, and count. |
| 80% of bandwidth | One notification. |
| 100% of bandwidth | Pictures on public pages stop (503). Text and forms keep working. |
| 200% of bandwidth | Public pages show "temporarily unavailable" until the next month (UTC). |

Picture bytes are measured. Page bytes are an estimate (250 KB per view), because the server cannot see compression or browser caches.
Robots count towards bandwidth but not towards visits. The decision to serve is kept for 30 seconds per process, so a limit can be passed
slightly. This does not protect against a flood of requests; that needs the host or a CDN.

## Results
`page_traffic` holds totals per page, day, source group and device. No cookie, IP address, visitor ID or referring address is stored, so
Torch counts page views and not people. "Later bought" lists paid orders from people who answered a form first; it shows order in time, not cause.
The same figures feed Business DNA (recorded facts), the `website_rate` metric (proposals and impact) and Radar.

## Radar
Radar proposes a website, landing page, registration page or partner page only when the brand's own records show the need, and an A/B test
for a page with at least 200 visits and fewer than 1% answers. Approving starts a mission: Creative drafts, and publishing needs its own approval.

## Editing and copies
- Click text in the preview to change it. Mobile, tablet and desktop use the real width, because public pages use container queries.
- Product sections read the product list when the page is opened: archived products disappear, and a button appears only for a confirmed link.
- "Write it for me" uses the brand's own AI provider. Numbers that are in no source become "[check this number]", which blocks publishing.
- "Download as files" exports the live release as HTML, CSS and pictures. Forms link back, because they need a server.

## Not done
- No real AI model has written a website yet, and no real domain has been verified, so **custom domains are not production-ready**.
- Checkout on the website is not built. A product button opens the link the owner confirmed.
