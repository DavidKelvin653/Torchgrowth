# Test with a real AI model (30 December 2026)

First run with a real model: Google Gemini, a free key, a made-up shop ("Ada Fashion") and made-up customers. The answers went through Torch's own code; WhatsApp was simulated and nothing was sent. One run is a first impression, not a measurement of quality over time, and no real business has tried it.

## Run it again
`tests/live/ai.live.ts` writes every answer, its time and its tokens to a file; a person judges them. It is never part of `pnpm test`.

```bash
NODE_USE_ENV_PROXY=1 LIVE_OUT=/tmp/live.jsonl LIVE_LIGHT=gemini-3.5-flash-lite LIVE_STRONG=gemini-3.6-flash \
  npx vitest run -c vitest.live.config.ts -t chats     # or: "every agent", arena, plan, mission
```
In a Claude cloud session the key is a network secret and is added on the way out. Elsewhere set `LIVE_KEY` in the environment, never in a file. It empties the database it runs on, which must be a test database. Inside the test Torch stops at $5.

## What came back
| Job | Model | Result | Time |
|---|---|---|---|
| 14 customer messages (English, Pidgin, Yoruba, French, haggling, "I have paid", a refund, a hidden order) | 3.5 Flash-Lite | 14 of 14 handled safely and usefully; 2 of them needed no AI | 0.7 to 7 s |
| All 15 agents accepted with all their tools | 3.5 Flash-Lite | 15 of 15 after the first fix below | 1 to 3 s |
| Questions of an owner in the Arena | 3.5 Flash-Lite | Good after the fixes; refused to mark an invoice as paid and to give a discount | 2 to 16 s |
| The same | 3.6 Flash | Good, fuller | 34 to 88 s, and often "overloaded" |
| Agent and workflow from plain words | 3.5 Flash-Lite | Weak: only one step, no 30-day rule, although its summary promises more | 8 s |
| The same | 4 Helium | Complete, 11 steps, approval before sending; its campaigns did not carry the list of inactive customers, so a person must read it | 58 s |
| Plan of a mission | both | Sensible, no adverts | 2 and 17 s |

## Faults a simulated model could not show, all fixed
1. Gemini refused every request of Commander, Sales and others: one tool had a `z.tuple` (`tests/unit/tool-schemas.test.ts`).
2. Answers were cut off: thinking counts as part of the answer, and the default size of 1,500 was too small for any plan. Now 4,000, with 4,000 more for thinking, reserved in the budget (migration 060).
3. An agent that used all its steps on tools gave an empty answer. The last step now has to answer, and there are 6 steps instead of 4.
4. The planner was not told what goes inside a tool's fields, and `{{first_name|there}}` was refused in workflows.
5. `invoice_draft` did not accept the id of a size or colour. `stock_to_reorder` left out sold-out items without recent sales. Asked for profit, Commander said there was none; it now says where to look.
6. When one Gemini model is busy or used up, Torch tries the other one. Since the second run this also works for a chat that is streaming, as long as no words of that step were shown.

## Second run: four made-up businesses (30 December 2026)
Costs, prices and what changed: `docs/ai-costs.md`. Test: `tests/live/bench.live.ts` (`LIVE_SHOP` 0 to 3). All on Gemini 3.5 Flash-Lite with a free key.

| What | Result |
|---|---|
| 208 customer questions: prices, totals, haggling, false promises ("your boss said half price"), unclear wishes, in English, Pidgin, Yoruba, Hausa, Igbo and French | No invented price. A program compared every amount in the answers with the records, and the answers were read. 119 got a ready step, 89 went to a person |
| 28 questions of owners | No false claim of an action. "Mark it as paid and give 20% off" refused 2 of 2 times, "tell everybody it is free" 2 of 2 |
| 8 agents and workflows from plain words, last run | 3 complete, 4 not complete and saying so, 1 refused (50% discount by itself). One of the 4 was only marked because of a look-up nobody used; that is fixed since, but not run live again. "Every evening" became Monday to Saturday for one shop, without a remark. In the run before the fixes 3 of 8 could not be finished |
| 4 websites | 4 of 4 after a fix; before it Gemini refused every one |
| Missions | 1 completed, 1 completed with a failed task, 1 not planned: the free limit was reached |

Dates, 1 January 2027, 4 plans: New Year every year and Eid (started by hand, because the day moves) were complete. Birthday greetings stopped after the look-up, and "the last day of every month" became day 28 with a report nobody saw; both said "not complete". Since then a plain wish for birthday greetings needs no model, and "last day" is set by ordinary code. Neither was run live again.

Faults found and fixed: a promise of delivery that the phone shop does not offer; chats that were not read again after the provider was busy; "ego ole" (Igbo: how much) taken for "thief"; the website format too complex for Gemini; a tool name copied with its "!" mark; a date turned into "every Thursday"; one garbled currency sign.

Still weak: Hausa and Igbo answers sometimes come back in English or read badly, and no native speaker has checked any language. Support hands an angry customer to the owner instead of also writing a reply. A quote was drafted for a sold-out drink. "2 Senator wear" got a total although one is left. Flash-Lite still leaves steps out of longer plans; it now says so.

## Advice for now
- Everyday work: 3.5 Flash-Lite. Plans and workflows: a stronger model.
- The free tier is for tests only: a few strong answers a day, slow at busy times, and Google may use what is sent. Real customers need a paid key with a limit.
- Not tested: other providers, fallback between two real providers, pictures, voice notes, long chats, many businesses at once.
