# Growth Studio and Business Studio

Slice 1 of `docs/studios-spec.md` ("Studio foundation"). Two ways to look at one brand: the same records, agents, rights and approvals. A studio only chooses which menus and agents come first.

## Rules
- Off until the installation's owner ticks "Show two studios" in Settings (`system_settings.studios`). While off, every page and menu is as before.
- `src/lib/studios.ts` arranges pages that exist; it never adds or takes away a right. `tests/integration/studios.test.ts` holds the list of files that may read the studio: no route, role, mention or Guardian file.
- Each studio has five destinations. A page under one studio only still opens by link in the other, and says where it belongs.
- The choice lasts until the browser closes or the person signs out (cookie `tg_studio`), or until changed when they ticked "Open the same one next time" (`user_prefs.studio`).
- The last page of each studio is kept in the browser tab, per person and brand. Words typed in the Arena are kept as a draft on the device; signing out removes them.

## What the spec asks for and what there is
| Asked | State |
|---|---|
| Two cards, switcher on every page, two Arena views, flag, reversible migration, T13, T14 | Working |
| "I'm not sure where to start" | Working: opens the guided start, see below |
| Growth: Commander, Scout, Creative, Publisher, Tracker, Guardian | Working, existing agents |
| Growth: Audience Manager | No agent of that name. Audience opens Customers; CRM agent does that work |
| Growth and Business: Partnership | Agent "Affiliate" for partner programmes; the ready-made Partnership Agent is added from Templates |
| Business: Sales, Commander, Guardian | Working, existing agents |
| Business: Revenue Doctor, Finance, Marketing, Operations | Pages (Revenue Doctor, Finance, Marketing, Operations), not separate agents: planned |
| Business: Business Strategist, Customer Recovery | No agent of that name: planned |
| Discover, Create, Launchpad, Growth Board | Existing pages under these names, plus "Your path" and "Launch calendar" |
| Connected missions | Working as "Shared missions", see below |
| TorchRise, career, professional tools, device widgets, member network, rewards | Planned, nothing built |
| Tracker with ranked evidence (Phase 1 of the spec) | Planned. The existing tracking bots are under Trackers |

## Guided start (slice 2)
"Your path" (`/path`) and "Launch calendar" (`/countdown`), code in `src/path`. Only while the studios are on. Everything is fixed text and plain rules: no model, no cost, no connected account.
- **Questions**: nine, one at a time, all may be skipped; answers are saved one after the other, and leaving goes on at the same place. They belong to one person in one business; the owner's full download holds them too.
- **Directions**: eleven in `routes.ts`. Three are shown at a time, of three kinds. Money, camera and computer rule out what cannot work. None is placed higher because of who owns something (tested). Two can be combined. Costs and times are our own estimates, not checked with real beginners.
- **Steps**: eight, one a day, with an example, a smaller version after a missed day, another way in when stuck, another day, skip and a break. Nothing is erased: `path_events` is only added to, and an earlier direction can be opened again.
- **Evidence**: "You said" is the person's word. "Seen in Torch" comes from paid orders, published posts, sign-ups and active workflows since the direction began; practice, test payments and simulated posts never count. An untouched sheet is no evidence.
- **"Do it with me"** writes a request in the Arena for the person to send. That one needs a connected AI model.
- **TorchForge and Infarate**: checklists and a brief to download, with a line that they belong to the same company. Nothing is sent and no terms are claimed.
- **Agents**: Commander, Scout and Creative may read the path (`guided_path`). No agent marks a step as done.
- **Launch calendar**: the 90-day template, backwards from the day, from where the person is. It publishes nothing and says what is missing.
- **Not built**: answering by voice (a phone's keyboard can dictate), a reminder for the daily step (TorchRise, slice 4), a weekly review with proposed changes (there is a short count of the last 7 days).
- Spec tests: T17, T18, T19 (export only) and the first half of T20 in `tests/integration/path.test.ts`, `tests/unit/path.test.ts`, E2E T70. The second half of T20, no second dispatch after an approval retry, is held by the existing publishing tests.

## Shared missions (slice 3)
`/joint` (Launchpad and Growth Board), code in `src/joint`, tables in `migrations/066_shared_missions.sql`. A mission stands on a launch that exists; launches without one work as before. It sends, posts and spends nothing: it can only hold things back. No model is asked.
- **Offer**: a manager says yes to the exact prices and costs (`joint_offers.terms`), a biggest discount that stays above cost, and a smallest stock. A changed price, cost or product ends the yes. The limit gives nobody a discount.
- **Holding back**: `jointTick` (every 10 minutes) pauses on changed terms, low stock, used-up limit, a yes taken back or an archived launch, and tells the owner once. `holdPost` asks the same again just before a post of that launch goes out. Only a manager starts it again. Ending a mission lifts the hold. The limit compares the campaign costs that were entered; it does not stop an outside ad account.
- **People**: everyone on the waiting list is brought into Customers once (`joint_leads`), with the words they agreed to. An earlier "no messages" stays. Someone who leaves the list with their own link no longer gets offers, when that list was the reason they got them (this holds for every launch).
- **Results** (`results.ts`): never stored. An order counts once, through a link of the launch or a buyer who joined the list within 30 days; the latest list wins. Refunds, also partial ones, come off. Missing costs are named and the sum then reads "Left, at most". It says that a linked sale is no proof, and compares all sales of the product with as many days before, or says that there are no records.
- **Someone who sees only their own customers**: the owner shares one mission; it opens under My customers. They see yes or no, price, page, approved facts and two counts, and may send a post idea. Access is read at every request, no copy is kept, and a change of role ends it.
- **Agents**: `shared_missions` gives the same view without money to Commander, Scout, Creative, Boost, Tracker, Publisher, Sales and Commerce. Nobody's agent changes a mission.
- **Names**: `@Business.Finance`, `@Business.Sales`, `@Growth.Creative`, `@Growth.Tracker`, `@Growth.Publisher` and a few more find the agent that does that work. Finance is Commerce; there is no separate finance agent.
- **Not built**: sending complaints to support and partnership proposals to a reviewer from inside a mission (the inbox and Partners do that today), choosing another accountable person than the one who made it, a currency of costs other than the mission's.
- Spec tests: T15, T16 and the first half of T20 in `tests/integration/joint.test.ts`, E2E T71.

## Undo
Untick the switch: menus return at once. To remove it for good, go back to the earlier code and run the lines at the top of `migrations/066_shared_missions.sql`, `migrations/065_guided_path.sql` and `migrations/064_studios.sql`.

## Next task
Slice 4, TorchRise (T21 to T26): a morning routine, what a phone allows and what it does not.
