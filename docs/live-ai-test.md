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
6. When one Gemini model is busy or used up, Torch tries the other one. This works for work in the background; a chat that is already streaming still shows the error.

## Tokens and cost
Prices were read from search results, not from Google's own page, and change: about $0.30 in and $2.50 out per million tokens for 3.5 Flash-Lite. **Check them at ai.google.dev/gemini-api/docs/pricing before setting plan prices.**

| Job | Tokens in | Tokens out | About |
|---|---|---|---|
| Read one customer message | 425 | 45 | $0.0003 |
| One question to an agent (2 to 4 steps) | 16,000 to 46,000 | 100 to 1,000 | $0.005 to $0.016 |
| One mission plan | 930 | 320 | $0.001 |

For a busy shop with 1,000 customer messages and 300 questions a month that is roughly $2 to $5 on Flash-Lite. Missions, images and voice notes are not in it. Most of the cost of a question is the list of tools, sent again at every step (7,000 to 11,000 tokens): sending fewer tools is the first way to save.

## Advice for now
- Everyday work: 3.5 Flash-Lite. Plans and workflows: a stronger model.
- The free tier is for tests only: a few strong answers a day, slow at busy times, and Google may use what is sent. Real customers need a paid key with a limit.
- Not tested: other providers, pictures, voice notes, long chats, whole missions, many businesses at once.
