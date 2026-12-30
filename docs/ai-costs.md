# What AI does, and what it costs (30 December 2026)

**The rule:** AI decides where reasoning adds value; ordinary software carries out what is predictable. A workflow is designed once with AI and then runs without it. `tests/integration/ai-costs.test.ts` holds a list of the only files that may ask a model; a new one must be added there on purpose.

## Without AI, always
Tracking bots, schedules, reminders, reports, stock, invoices, sums ("2 × Cap = ₦7,000"), prices and stock questions in English and Pidgin, order reading when every word is known, workflow steps, `tell_owner` reports, and six plain questions in the Arena (who owes me, what is running low, who is waiting, which bills, what sells best, open orders): `src/agents/quick.ts`, through the Guardian like any tool.

## Measured cost
Gemini 3.5 Flash-Lite, four made-up Nigerian businesses (fashion, restaurant, phone repair, beauty), `tests/live/bench.live.ts`. Price used: $0.30 in and $2.50 out per million tokens. Nothing was sent to anyone. Dollar at about ₦1,390.

| Job | Studio | Tried | Average | About |
|---|---|---|---|---|
| Customer message (80 of 208 needed no AI) | Business | 208 | $0.00014 | ₦0.20 |
| Question to Sales, Support, CRM, Commerce | Business | 10 | $0.0034 | ₦4.70 |
| Question to Creative, Boost, Scout, Tracker, SEO | Growth | 12 | $0.0024 | ₦3.40 |
| Question to Commander | both | 6 | $0.0016 | ₦2.20 |
| Agent or workflow from plain words, once | both | 8 | $0.0064 | ₦8.90 |
| Draft of a website | Growth | 4 | $0.0017 | ₦2.40 |
| Autonomous mission with 2 or 3 tasks | Growth, mostly | 2 (one had a task fail when the free limit was reached) | $0.0069 | ₦9.60 |
| Tracking bots | Growth | code checked | $0 | ₦0 |
| Voice note, one minute | Business | **not tested** | $0.003 to $0.006 | ₦4 to ₦8 |

Voice prices come from another website, not from the provider. Pictures and video are made by Torch's own software and cost server time, not AI.

### One business in a month (calculated from the table, not observed)
| | Messages | Questions | Plans | Missions | Voice | Business Studio | Growth Studio | Both | Total |
|---|---|---|---|---|---|---|---|---|---|
| Small | 200 | 30 | 2 | 4 | 0 | $0.08 | $0.06 | $0.01 | **about $0.15 (₦210)** |
| Normal | 1,000 | 300 | 5 | 30 | 100 min | $0.95 to $1.25 | $0.57 | $0.03 | **$1.55 to $1.85 (₦2,150 to ₦2,600)** |
| Heavy | 10,000 | 1,500 | 10 | 90 | 500 min | $5.45 to $6.95 | $2.40 | $0.06 | **$7.90 to $9.40 (₦11,000 to ₦13,100)** |

Not in it: WhatsApp's own fees, payment fees, servers, email, people. A stronger model costs 2.5 to 6 times as much for each token.

### What this means for a ₦1,000 plan
₦1,000 is about $0.72 before payment fees, servers and tax. It carries a small business and not a normal one with free use of AI. Give each plan an AI allowance: for ₦1,000 about $0.20 a month (about 60 agent questions, or 1,400 messages). Software that needs no AI goes on when it is used up. The limits exist (below); selling plans is still off.

## Prices checked
- Google Cloud's page (read 30 Dec 2026): 3.5 Flash-Lite $0.30 / $2.50; 3.5 Flash $1.50 / $9.00; **3.6 to 3.8 Flash $0.75 / $3.75 until 31 Dec 2026, then $1.50 / $7.50**; 3.1 Pro Preview $2 / $12; 4 Helium $1.50 / $7.50. Remembered input about a tenth; Batch half price. https://cloud.google.com/vertex-ai/generative-ai/pricing
- Google's Gemini API page cannot be opened from the test machine. A search engine's copy shows the same $0.30 / $2.50 and a free tier. https://ai.google.dev/gemini-api/docs/pricing **Open it yourself before setting prices.**
- OpenAI lists speech by tokens, not minutes. https://developers.openai.com/api/docs/models/gpt-4o-mini-transcribe

## How it is kept low and under control
- **Only fitting tools** (`src/agents/pick-tools.ts`): at most 9 plus `more_tools`, chosen by words, not by a model. It can leave a tool out, never add one an agent may not use. A question went from 16,000 to 46,000 tokens down to about 4,000 to 8,000.
- **Another model goes on** (`src/ai/engine.ts`, `src/ai/health.ts`): only among models the owner allowed. Four models at most, a second round only when all were busy. A busy model rests 30 seconds to 10 minutes, an hour when its day limit is used up. What finished steps did is handed over as text, and the same change is never done twice. Words already shown are never replaced: then the answer ends with the reason. A budget never moves on to another model.
- **Limits** under AI Engine: brand, each person, one person, agent, provider, mission and department, each by day and month, in tokens or dollars, reserved before every step.
- **Report** under AI Engine: this month by job, studio and person, with the pace of the month (`src/ai/costs.ts`). `ai_usage.cached_tokens` records remembered input; the cost still counts it at the full price, so it is never shown too low.

## Never claims what it did not do
- A plan's summary is written from its steps (`src/workflows/honest.ts`), never by the model. Missing parts go back to the model at most twice and are then shown to the owner.
- An answer that says "I have sent it" without a matching action gets one line: "Checked by Torch: nothing was saved, sent or changed for this answer" (`src/agents/claims.ts`). It reads English only.
- A reply to a customer about a service that stands in no record (delivery, guarantee, parts, exchange) goes to a person.
- One message to a group is one step, `mail_send_group` or `wa_send_group`. The owner approves the exact words and the rule for who gets it, for example "bought before, but not in the last 30 days".
