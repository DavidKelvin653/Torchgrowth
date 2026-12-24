# The CEO's Dream Engine: architecture and status

Extends the existing engine, Guardian, missions, attribution and approvals. No second agent framework, no new dependency, no new paid service.

## Navigation
`src/lib/nav-map.ts` is the single source: five destinations (Arena, Growth, Workspace, Insights, Agents), contextual tabs with "More", an account menu, quick actions, pins and the command palette (Ctrl/Cmd+K). A new feature is a tab there. A unit test fails if a page is unreachable or a link has no page.

## Decision core
- **Business DNA** (`src/agents/dna.ts`): facts read live from records, plus statements marked `verified`, `inferred` or `assumption`. Only the owner can verify (enforced in code and by a database constraint). Agents receive the two groups separately.
- **Autonomy** (`src/agents/autonomy.ts`), enforced inside the Guardian:

| Level | Read | Drafts | Routine controls | Sensitive tools | Missions |
|---|---|---|---|---|---|
| Advisor | yes | no | no | no | owner starts |
| Assistant | yes | yes | asks | asks | owner starts |
| Operator (default, as before) | yes | yes | yes | asks | owner starts |
| Autopilot | yes | yes | yes | pre-authorised ones run | owner starts |
| Executive | yes | yes | yes | pre-authorised ones run | one low-risk mission at a time |

  Autopilot and Executive need confirmation, an expiry (up to 90 days), a daily limit and optional hours. They fall back to Operator when they expire. Only `bot_configure` and `sales_close_deal` can be pre-authorised. Messaging, spending, page publishing, promotions and partner decisions always ask. Post publishing keeps its separate campaign authorisation.
- **Proposals** (`src/domain/proposals.ts`): discovered, prepared, why, impact, resources, evidence, risks, scores and one stored action. Approval claims the row atomically and runs the action once. A rejection is remembered for 60 days. An attached metric is stored at approval and read again after 14 days; the result is shown as "before / after", never as proof of cause. Agent-written proposals are never classed low risk, so they cannot start by themselves.

## Intelligence (deterministic: no model call, no cost)
- **Opportunity Radar** (`radar.ts`), every 6 hours: quiet customers with consent, abandoned carts, products bought together, repeated words in customer messages, searches ranked 8–20, partner potential, bot findings. Each has a minimum sample.
- **Revenue Doctor** (`doctor.ts`): 30 days against the previous 30. Says "not enough data" below its minimum. Thresholds are Torch's own starting points.
- **Impact** (`impact.ts`, `metrics.ts`): one currency at a time, refunds removed, traced and untraced revenue shown apart.
- **Briefings** (`briefing.ts`): daily, and weekly on Mondays, at the brand's chosen hour.
- **Simulator** (`simulator.ts`): eight decision types, 4,000 seeded draws from triangular ranges, 10th/50th/90th percentile, sensitivity. Arithmetic on assumptions, not a forecast.
- **Agent Academy** (`academy.ts`): 30-day tool success, task success and owner approval rate. No score below 10 actions. It gives advice only; agents never change their own rules.

## Page builder
`src/domain/pages.ts`, `/pages`, public at `/p/<slug>`. Structured blocks only, no HTML or scripts. Every save is a version; only the published version is public. Placeholders in [brackets] or a form without a privacy link block publishing. Public forms cannot change an existing contact or undo an unsubscribe. Marketing consent is an unticked box stored with its wording; the address is not verified by email.

## Websites
`src/domain/sites.ts`, `/pages?s=<id>`, public at `/s/<address>/<page>`, team-only preview at `/preview/<id>`. A website's pages are ordinary `site_pages`, so versions, forms, answers and A/B tests are shared with single pages.
- **Releases:** publishing stores the look, the menu and the exact version of every page in one transaction. Going back to an earlier release publishes its content again as a new release; drafts are not touched. A removed page stays public until the next publish.
- **Checks before publishing:** text in [brackets], links to missing pages, forms without a privacy link, and images that are missing or whose rights are not confirmed.
- **Approval binding:** an agent's website proposal carries a fingerprint. If anything changed since, approval is refused.
- **Images:** a library image is public only while a live page uses it, resized and with camera data removed.
- **Look:** accent, background, typeface, corners. Colours are adjusted so text and buttons stay readable (tested for WCAG AA contrast).
- **Search engines:** titles, descriptions, canonical addresses and `sitemap.xml` per website.
- **Own domain:** see `docs/custom-domains.md`.
- **Not built:** nested pages, uploaded logos, blog, shop checkout.

## Team roles
`src/lib/roles.ts` holds one table, checked by `authed` for every state-changing request. **Deny by default:** an unlisted change needs a Manager. Viewer reads; Editor prepares; Manager approves, publishes, sends and connects; Owner also manages people, autonomy, AI keys and budgets. A unit test reads every endpoint from disk and fails if a Viewer could change brand data. Every member, including Viewers, can see customer details.
Invitations (`src/domain/team.ts`) are single-use links valid for 7 days. Only a hash is stored and Torch sends no email. Invited people get access to that brand only and cannot create brands or use the installation-wide stop.

## A/B tests
- **Pages** (`src/domain/page-tests.ts`): the live version against another saved version, measured by sent forms. Visitors per version are fixed before the start. The result is judged once, after both versions reach that number and 7 days pass, at p < 0.05. It ends without a result after 60 days. The better version is recommended, never published automatically. A cookie stores only A or B for 60 days and no identifier; check whether your cookie notice must mention it. Bots are left out by user agent.
- **Email subjects**: optional second subject per campaign, split by a hash of the contact and judged on clicks (opens are unreliable), with at least 200 delivered per subject. Simulated delivery never produces a winner.

## Customer value and churn
`src/domain/value.ts`: spending, first-year value (needs 30 customers known for a year) and a late / likely-lost rule based on the customer's own gap between orders, or the shop's typical gap (needs 20 repeat gaps). It is a rule, not a prediction model. The Radar proposes a check-in only for regular, late customers with email consent.

## Industry starters and walkthrough
`src/agents/packs.ts`: nine starting points added as normal draft agents. The walkthrough is a skippable five-stop panel, available again from the account menu.

## Coverage of the 27-part brief
| Area | State |
|---|---|
| 1 Existing systems preserved; 2 navigation; 3 UI, light and dark themes | Done. Older screens keep their card layout. Walkthrough built. |
| 4 Arena boardroom | Built on existing Team, Debate, consult and @mentions. Agents can now submit proposals and check for existing work. |
| 5 Business DNA; 6 Radar; 7 Autopilot; 9 Missions; 10 Simulator; 11 Revenue Doctor; 20 Briefing; 24 Control Centre | Done as described above. Radar does no open-web research: only your records and official APIs. |
| 8, 23 Execution and page builder | Websites, pages, forms, events and surveys done. Custom domains built, not yet tried with a real domain. Mini-apps are not built. |
| 12 Customers | Segments, scoring, carts and consent-based recovery. Value and a rule-based churn risk are built; a trained prediction model is not. |
| 13 Products; 14 Partners | Ideas from bundles and repeated requests; existing affiliate programme. External partner search is not built. |
| 15 Experiments | Posts, pages and email subjects. Price and audience tests are not built. |
| 16 Guardian | Existing checks plus the autonomy gate and page checks. Public reputation monitoring is not built. |
| 17 Academy; 18 Gateway; 19 Impact; 22 Social | Academy and Impact are new. Gateway and social publishing are unchanged. |
| 21 Marketplace | Custom agents, versions and import/export exist. Nine industry starters. No marketplace or third-party sandbox. |
| 25 Economics | Usage metering and hard AI limits exist. No plans, entitlements or billing. |
| 26 Security | Existing controls. Team roles are built. Backups depend on the host. |

## Not verified live
No real AI model, social network, email, WhatsApp or store has been used with these features. Agent behaviour is tested with simulated models. Everything listed as deterministic is tested against a real PostgreSQL database.

## Website builder additions (branch business-builder)
Editing on the page, screen sizes, logo, search settings, product and WhatsApp sections, copies, export, results, hosting limits and Radar website proposals: `docs/hosting.md`.
