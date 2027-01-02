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
| TorchRise | Working on pages and in tests, not yet tried on a real phone, see below |
| Career: first usable slice and professional tools | Working, see "Careers" below. The home-screen preview is "At a glance" |
| Coaching credits | Working, off until the owner sets how many may be given out |
| Widgets as a page inside Torch, sharing from other apps | Working, see "At a glance" below |
| Tiles on the phone's home screen, floating shortcut | Planned, need an Android or iPhone app |
| Member network and "Help elsewhere" | Working, both closed until the installation's owner opens them, see "Member network" below |
| Partner offers, live partner connections, groups and events, verified skills | Planned, nothing built |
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
- **Not built**: answering by voice (a phone's keyboard can dictate), a reminder for the daily step (TorchRise, slice 4).
- **Weekly review** (`reviewOf` in `path.ts`, migration 074): once in seven days of an active path, a look back with at most three proposals by fixed rules: a slower or faster pace (one step a day, every three days, a week), going back to the skipped check with real people, or marking a step that Torch has a record of. Nothing changes before the person chooses, "Leave it as it is" is a full answer, and a break is never reviewed.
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
- **Passing on** (migration 074): a complaint of somebody on the list or a buyer becomes one support ticket, also after the end; an offer to work together waits in Partnerships as "found" with what they offer. Nobody is written to. A manager chooses who answers for the mission among owner, managers and editors.
- **Not built**: a currency of costs other than the mission's.
- Spec tests: T15, T16 and the first half of T20 in `tests/integration/joint.test.ts`, E2E T71.

## TorchRise (slice 4)
`/rise` (beside Briefing in both studios), code in `src/rise`, tables in `migrations/067_torchrise.sql`, `rise_tick` every minute. One routine per person. Nothing here asks a model, sends to a customer, publishes, pays or approves.
- **Briefing** (`brief.ts`): read fresh at every opening with the person's rights, never stored. One thing first, with its source, period and last change. "Why?" gives the comparison and says what it does not prove. Practice chats, test payments and the practice account never count. Old figures carry their date; with nothing recorded it says so and offers the next task.
- **Talking** (`talk.ts`, `say.ts`): fixed rules in English. Unclear times are asked for. Publishing words become a private draft. Paying, messaging and approving are refused with the place to do it. "Set" is said only after it is stored.
- **Voice** (`voice.ts`): the browser's own. Off until "Talk" and a yes; ends at a pause, can be interrupted with a button, stops on Stop, silence twice, leaving the page or a locked screen. Torch keeps no sound. Chrome may send the sound to Google; the page says so. Uncertain words are shown for checking, not acted on.
- **Ringing** (`schedule.ts`, `routine.ts`): each moment is claimed once in the database, then sent to the one phone that was chosen. At most three snoozes. More than 20 minutes late it comes silently, after 6 hours not at all. Quiet hours silence reminders and the evening, never the chosen wake time. Home time or the phone's time when travelling.
- **Locked phone**: fixed words only. Snooze and Turn off work without opening Torch, with a key that lasts an hour and signs nobody in.
- **Evening**: writes to exactly the step that was on the screen, or keeps a private note for a shared mission. It never counts missed days.
- **Pause** takes back planned mornings and evenings. Reminders set one by one stay. Losing access to the business ends its rings.

### What was tried, and how
| | In tests (pretended clock, message service, microphone, voice) | On a real phone |
|---|---|---|
| Ring on the open page, snooze, turn off | Yes | Not tried |
| Ring while Torch is closed | Yes, up to handing the message over | Not tried |
| Restart, clock change, travel, double delivery | Yes | Not tried |
| Denied notifications, no voice support | Yes | Not tried |
| Speaking and listening, accents, noise | Only what the page does with the words | Not tried |
| Calendar file | Its content | Not opened in a calendar app |

**Limits of a web app**: a closed web app cannot set a real alarm. The phone may delay or silence the message (Do Not Disturb, battery saving, no internet). The page says so and offers the phone's calendar. A guaranteed alarm needs an Android app, which does not exist.
**Not built**: speech in Hausa, Igbo or Yoruba; interrupting by voice alone; "after breakfast" as a learned time; an alarm sound while Torch is closed and offline other than by the calendar; competitor comparisons beyond what the trackers noticed.
- Spec tests: T22 to T26, and T21 except for the real device, in `tests/integration/rise.test.ts`, `tests/unit/rise.test.ts`, `tests/unit/rise-phone.test.ts`, E2E T72.

## Undo
Untick the switch: menus return at once. To remove it for good, go back to the earlier code and run the lines at the top of `migrations/067_torchrise.sql`, `migrations/066_shared_missions.sql`, `migrations/065_guided_path.sql` and `migrations/064_studios.sql`.

## Next task
Slice 5, careers (T27 onwards, "First usable slice" in the spec): career start, a free editable CV and portfolio to download, one saved opportunity, a daily coaching task and a capped starter reward (none issued during development).

## Careers (slice 5)
"Your career" (`/career`), code in `src/career`, migration 068. Only while the studios are on. Everything is fixed rules except the AI coach.

**Whose it is.** The records belong to a person. No table has a business in it, no business export, audit entry, agent or Arena chat holds them, and no role opens them. Whoever can read the database itself, or its backups, can technically read them.

**What it does**
- **Discovery**: five career goals, 16 roles and 42 skills in our own words (`catalogue.ts`). Three roles to compare, each with its reason. No statement about demand or pay.
- **What you did**: typed, pasted and sorted, or read from a public GitHub project (facts about the project only). Two ticks: "This is true" and "I may show this". Without them it stays out of CVs, posts and links.
- **CV** as PDF and Word, versions for one vacancy (order changes, facts never), portfolio as one file, a letter with open places that only the person can fill.
- **Jobs**: paste text or a link. A page's own vacancy data is read first. LinkedIn, Indeed, Glassdoor and Meta are never read by us. Fit in words, never a score. Warnings when it asks for money or bank details. Saved links are looked at again every few days; a closed one stops its reminders.
- **Applied** needs the person's own word for when and how. Torch sends nothing.
- **Posts** out of confirmed work; to go online through Torch it becomes a normal draft in the business, with the normal approval.
- **People**, a first message to copy, one follow-up. **Practice** typed or spoken, with fixed feedback.
- **Share**: a link for one reader, 7, 30 or 90 days, stopped at once. Only its fingerprint is stored. Skills are "Self-reported" or "Evidence attached"; the database has no "verified".
- **Plan** of 60 to 180 days, ticked from what is recorded, one task a day, and a line in TorchRise.
- **Coaching credits** (`credits.ts`): 5 + 2, once per person, never above the owner's total (Settings, 0 at first). One credit is one AI comment, paid by the AI of a business the person owns and never an employer's. It comes back when no comment arrives.

| Test | State |
|---|---|
| T27, T29, T31, T32, T33 | PASS in automatic tests (pages of other sites were pretended) |
| T28 | PASS: no secret and no employment in a draft. Publishing uses the existing approval, tested there |
| T30 | PASS for text and privacy. Voice uses the same browser parts as TorchRise and was not tried on a real phone |
| T39 | PASS for career, path, TorchRise and the tiles |

**Not done**: reading real vacancy pages and GitHub from a running server, the AI coach with a real model, testimonials, disputes about a claim, company research, a list of openings from a partner. **Undo**: first line of migration 068, and take the page out of `studios.ts`.

## At a glance (slice 6)
`/glance`, code in `src/glance/glance.ts`, migration 069. Only while the studios are on. Fixed rules, no model, no cost.

- **Tiles**: morning briefing, live business (confirmed payments of 7 days, or one shared mission), next step (path or career), opportunities (the radar's list or saved roles), talk to Torch, agent activity. Three sizes, an order, up to twelve. "Use the usual four" sets it up in one tap.
- **Scope**: each tile keeps its own business, studio and mission and says so. Opening one switches the page to that business; the other tiles keep theirs.
- **Private**: names and figures are not even sent to the phone until a tap, unless somebody chose "Always shown". A tap's answer is covered again when the page is left or the phone is locked. "Never here" refuses even the tap.
- **Rights**: every read checks the person's place in that business again. Leaving it, or the "Own customers" role, takes the tiles away.
- **Without a connection**: `public/offline.html` shows the last look with its age, for three days at most, with private tiles by name only. Signing out, another person on this phone or a business that is gone removes it. A phone that stays offline cannot learn that a business is gone until it is online again.
- **Sharing from another app** (`/share`): the installed app receives text, a link or a picture. `public/sw.js` holds it in the phone's memory for five minutes and gives it to the page once; no server sees it. Phone numbers, email addresses and keys are covered first, names are not. "Put it in the Arena" only fills the box there. Cancel leaves nothing behind. This works without the studios switch.

| Test | State |
|---|---|
| T36 | PASS in the page. On a phone's home screen: not built |
| T37 | PASS in the page. A phone's real lock screen was not tried |
| T38 | Sharing PASS with a pretended phone. The floating shortcut needs an Android app, so refusing it cannot be tested; sharing does not depend on it |

**Not done**: real home-screen widgets and the floating shortcut (a web app cannot make them), sharing tried on a real phone. iPhones do not offer web apps as a place to share to. **Undo**: first line of migration 069, take the page out of `studios.ts` and `share_target` out of the manifest.

## Member network (slice 7)
`/network`, code in `src/network`, migration 070. Five switches in Settings, all off: "Open the member network", inside it "Groups", "Meetings of groups" and "Skills looked at by others", and "Show Help elsewhere". Fixed rules, no model, no cost, no message to anybody.

- **Who**: a person joins under a name of their choice and says that they are 18 or older. Others get a number made for the network, never the account, the business or "Your career". Being found by others is a separate tick, off at first.
- **Requests**: job, project, creator campaign, mentoring or doing something together, with pay, time, place, who can ask, skills and a last day within 90 days. Private details are kept apart. Phone numbers, links and email addresses are refused in everything that all members read.
- **Checking**: everybody's first request, and every one in which the fixed rules see something (fees, bank details, unpaid jobs, investing, no pay named), waits for the installation's owner. Three reports by different people hide a request at once.
- **Introductions**: one request between two people for one listing. Contact details and the private details are given out only after both said yes. A no is for good. Nobody sees who else asked, and nobody is told how many did.
- **Block** hides both from each other everywhere. It and a no outlast leaving and coming back. **Report** keeps what was written at that time. **Suspend** stops a member; leaving does not lift it.
- **Leaving** deletes what the person wrote. An empty entry without a name stays, so that blocks and refusals hold.
- **Groups** (`groups.ts`, migration 075, own switch, off): the installation's owner reads each new group first. Posts are seen only by its members; phone numbers, links, fees, investing and the like are refused. The founder leads, then whoever has been in it longest; the last one out deletes it. A no or a removal is for good, also after leaving and coming back.
- **Meetings** (own switch, off, only with groups): the address or link is shown only to people who said they come. The last place goes to one person. What mentions fees waits for the owner. Torch organises none of them. Who comes is reminded today and tomorrow in their own briefing and on the network page (`meetings.ts`), also when it is cancelled or being checked, and can take a calendar file that rings a day and an hour before. Nothing goes into the shared notices of a business.
- **Skills somebody looked at** (`reviews.ts`, own switch, off): members offer to look, the owner lets them. Others then read who looked, at what, when and until when (one year), and nothing while it is only asked, over or taken back. Nobody judges themselves, somebody they blocked or were introduced to. The reviewer can take it back with a reason, the member can object once, and the owner leaves it or lets somebody else look. Torch certifies nothing. On a career link it stands only if the person ticks it, without the name of who looked.
- **Help elsewhere**: TorchForge, Infarate, WorkBridge, Learnova and TalkLift, each with a way that works without them and a text to take along. Torch is connected to none, sends nothing and keeps only "went there" or "no".

| Test | State |
|---|---|
| T34 | PASS in automatic tests |
| T35 | PASS in automatic tests. No partner was ever connected |

**Not done**: a push to the phone before a meeting (the calendar file does that), mentoring records, partner redemptions, a second moderator besides the owner, an appeal inside Torch (support instead), news by phone or email when somebody asks (the morning briefing says it). **Before opening it to real people**: terms of use and somebody who checks every day. **Undo**: first line of migration 070.

**Next**: built, see "Listening" below.

## Listening (Tracker workstream, phase 1)
`/listen`, code in `src/listen`, migration 071, one switch "Open Listening" in Settings, off at first. Opened from the Bots page.

- **In**: links that a person pastes (each public page read once), pasted text, a person's own numbers, and once an hour what the business's own bots found. Reddit, X, YouTube, LinkedIn and others that close their pages to programs are never read: the person pastes the text. Torch does not search the internet.
- **Sorting**: fixed rules give the ten labels and five scores with a reason each (weights 6, 5, 4, 3, 2). The same page or words count once; nearly the same words join one card, and a person can take them apart. No model is asked.
- **Answer**: a free starting text with gaps to fill in, or Creative writes it when the person taps (uses the AI budget). Fixed checks stop a yes for: unread or forbidding rules of the place, too little evidence, unproven or strong claims, a hidden tie to the product, brackets left over, phone numbers and email addresses, any cost, a person who is not to be contacted, a paused mission.
- **Yes**: a manager's, for one exact text, place, name, day and cost, for seven days. Any change takes it back. Torch has no way to post: the person posts it and says so. "Not sure" has to be looked up before the text can be approved again. One answer for each card, held by the database.
- **Measured results** (`src/listen/outcomes.ts`, migration 073): a manager writes the goal, the page and where people agree, and gets a link for the answers and a secret address for the website's own server (`POST /api/webhooks/outcomes/<secret>`, body `event` visit or success, `id` a random code, `click` the `tg_click` value, `consent` true, `at` optional). Goal and the seven days are fixed before the first event. The rate is people who reached the goal within seven days of their first visit, over people who agreed, came through the link and whose seven days are over. Without such people there is no rate. Shown apart and never added: late, not linked, from elsewhere, still within seven days, did not agree (only a count is kept), sent twice. Codes are kept as fingerprints, for 400 days.
- **Comparisons** (`src/listen/tests.ts`, migration 074): one at a time. Expectation, audience, both ways, goal and days are written first. With counting on, each way gets its own link, and both sides count only people who came during the comparison and whose seven days are over. Without it, the person types the numbers and the result says so. A winner needs its full time, 100 people on each side and a difference that chance rarely makes (p under 0.05).
- **What it took** (`src/listen/spent.ts`, migration 076): hours of work and direct expenses, each for itself and each currency for itself. Torch puts no price on an hour and writes nothing into the books.
- **The last seven days** (`src/listen/digest.ts`): best find, answers posted, open cards, feedback, creators, and one next thing, by fixed rules. **Notices** in Torch: weekly (default), daily or never, and urgent ones only when switched on. None in the quiet hours (21 to 7 in the business's time unless changed), none when nothing happened, and never a stranger's words.
- **Creators**: "Hand to Partnerships" on a card adds the person there as a creator, with the score, the reason and the link.
- **Agents**: Commander, Scout, Creative and Tracker can read the best cards (`listening`), with strangers' words marked as data. They cannot approve or record.
- **Time**: texts of strangers are emptied after 90 days (7 to 365), or at once when a person says they were deleted at their source.

| Test | State |
|---|---|
| T01, T02, T06, T08, T10, T11 | PASS in automatic tests |
| T03 | PASS for closed, private, busy, missing and empty pages. Expired credentials do not arise: no account is connected |
| T04, T05 | PASS for the yes and for the record of what a person posted. Posting through a provider is NOT BUILT, so a provider's timeout was not tested |
| T07 | PASS for the block by name, one answer only and no cost. A manager hands a named creator to Partnerships; nothing is sent, and somebody marked "never contact" is refused there too, for writing and in the moment of sending |
| T09 | PASS in automatic tests, with events that the tests made up. No real website is connected |
| T12 | PASS: the full suites ran with it |

**Simulated**: the example mission, twelve made-up things for the ten jobs. **Phase 2 and 3, not built**: a connected source, posting through an account. They need accounts that only the owner can connect. Also not built: hours of work next to the costs of a mission. **The TorchForge pilot has not begun.** **Undo**: second line of migration 071.

## TorchRise as a conversation (2 Jan 2027)
- **No telephone.** There were never calls and there are none now: a browser message rings, the person taps **Start talking**, Torch speaks first and then listens. A website cannot start talking or listening by itself; every phone asks for that tap.
- **Voice** is what the browser has (speech recognition and spoken text), so it costs nothing. Talking over Torch cuts it short: the page listens while it speaks, leaves out its own words (`notEcho` in `rise/voice.ts`) and takes the rest as the next turn. Voice and typing are one conversation, kept on the server.
- **Rules first** (`src/rise/promise.ts`, `talk.ts`): goals, tasks, done, move, drop, list, progress, advice, reminders. A promise said in passing ("I will...") is written down after a yes. Something promised and not ticked off is asked about once a day, never counted.
- **A model** (`src/rise/coach.ts`, purpose `rise_coach`, the business's own AI and its budgets) answers only what the rules do not understand, only in the person's own turn and only after **Turn AI on**. It has no tools and can only suggest one task, which needs a yes. Email addresses and phone numbers are covered first. No alarm, check-in or timer ever asks it.
- **Check-in during the day** is a third moment beside morning and evening.
- **Privacy**: words only, never sound; deleted after 30 days, kept, or never stored, as the person chooses. Goals, tasks and talks belong to one person in one brand, and are in their download and their delete.
- **Simulated only**: the microphone, the voices and the model in the tests. Real phones differ in how well they hear while they speak; the switch "I can interrupt by talking" and the button Interrupt stay for that. **Later, if paid for**: a live speech model with more natural turns.
