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
| "I'm not sure where to start" | Opens Growth Studio with a ready request in the Arena, for the person to send. It needs an AI model. The guided Discovery is slice 2: planned |
| Growth: Commander, Scout, Creative, Publisher, Tracker, Guardian | Working, existing agents |
| Growth: Audience Manager | No agent of that name. Audience opens Customers; CRM agent does that work |
| Growth and Business: Partnership | Agent "Affiliate" for partner programmes; the ready-made Partnership Agent is added from Templates |
| Business: Sales, Commander, Guardian | Working, existing agents |
| Business: Revenue Doctor, Finance, Marketing, Operations | Pages (Revenue Doctor, Finance, Marketing, Operations), not separate agents: planned |
| Business: Business Strategist, Customer Recovery | No agent of that name: planned |
| Discover, Create, Launchpad, Growth Board | Existing pages under these names. Milestones and the adaptable launch calendar are slice 2: planned |
| Connected missions, TorchRise, career, professional tools, device widgets, member network, rewards | Planned, nothing built |
| Tracker with ranked evidence (Phase 1 of the spec) | Planned. The existing tracking bots are under Trackers |

## Undo
Untick the switch: menus return at once. To remove it for good, go back to the earlier code and run the two lines at the top of `migrations/064_studios.sql`.

## Next task
Slice 2, guided start: Discovery in short questions, a small first step, eight milestones with evidence, and the Launchpad calendar, behind the same switch.
