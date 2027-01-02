# The growth screens

Thirteen screens share one look (`src/components/screen.tsx`): a warm band with the name, one orange button, and the views of the screen under it. They follow the owner's pictures of 2 January 2027. Figures are always those of the business; the sample names and numbers of the pictures appear nowhere.

| Screen | Address | Views | What was there before, and where it is now |
|---|---|---|---|
| Dashboard | `/dashboard` | Overview, Activity, Tasks | the earlier dashboard: Activity |
| AI Campaigns | `/campaigns` | Campaigns, Drafts, Templates, History | ads and planned posts stand in one list |
| Ads Manager | `/promote` | Overview, Campaigns, Ad Sets, Ads, Audiences, Reports, Settings | the same, in the new look |
| Content Studio | `/studio` | Compose, Scheduled, Library, Calendar | Library and Calendar keep their own addresses too |
| Automation | `/workflows` | Workflows, Templates, Run History | all settings of a workflow: three dots |
| Audience & Leads | `/crm` | Leads, Segments, Pipeline, Value, Imports | the record of a person opens below |
| Analytics & Reports | `/analytics` | Overview, Channels, Attribution, Saved Reports | earlier analytics: Channels |
| Ad Creative Generator | `/commercial` | Create, Variations, Saved, Videos | Commercial Studio: Videos |
| Targeting Assistant | `/targeting` | Build audience, Suggestions, Saved | new |
| Budget Planner | `/budget` | Allocation, Forecast, History, Calculator | the earlier planner: Calculator |
| A/B Testing | `/experiments` | Experiments, Results, Archive | Growth Lab: Results |
| Competitor Tracker | `/competitors` | Watchlist, Content, Compare | adding a channel: the orange button |
| Trend & Keyword Intel | `/seo` | Trending, Keywords, Saved, Website | website checks: Website; Search Console import: Keywords |

## Where the words differ from the pictures, and why
- **Results**, not "Conversions", in the Ads Manager: a chat, a visit and a reaction are counted there, by the goal of each campaign.
- **Budget** of an ad is its total, never an amount for each day, because the owner says yes to one total.
- **Interest**, not "Search volume", for keywords: it counts how often the most watched YouTube videos of a country speak of a word. Nobody gives out search volumes for free, and Torch does not invent them.
- **New views**, not "engagement", for competitors: YouTube gives out views, likes and comments of single videos, but no engagement of a channel. Instagram, TikTok and LinkedIn give out nothing about others.
- **Estimated reach** stays empty until Meta is connected; Meta then counts it. Interests and exclusions are notes for people. They are not sent to Meta.
- **Portrait** is 3:4, **Feed** is 4:5 and **Story** is 9:16; in the picture Portrait and Story had the same size.
- One chart never has two scales. A small series is therefore flat beside a large one; choose it alone under "All counts".

## Rules to keep
- Nothing on these screens sends, publishes or spends. "Create brief" only writes the request into the Arena.
- Practice campaigns never enter a total. A change is shown only when both periods are known.
- A winner needs 1,000 views for each ad and a difference that is hardly chance.
- Everything is worked out by ordinary code. No model is asked. The competitor bot uses one more unit of the YouTube quota for each channel, for views, likes and comments of its five newest videos.
- Small pictures of competitors' videos come from YouTube (`i.ytimg.com` in the security header).
- The map of Nigeria is by Michael Chukwu, CC BY 4.0; the credit stands under the map and must stay.

Tables: migration 078 (`growth_goals`, `ad_months`, `ad_creatives`), undo line at its top. Tests: `tests/integration/growth-screens.test.ts`, browser T81.
