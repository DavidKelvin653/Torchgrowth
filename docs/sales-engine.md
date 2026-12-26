# Sales engine

One engine for any kind of business. An industry is a set of starting values (`src/sales/presets.ts`), never separate code.

## What it does
1. **Set-up from one sentence.** `/sales` reads "I run a car dealership in Abuja" by known words, without AI. 17 kinds of business have a preset; anything else starts as "other" with its own details. The owner sees everything first. One confirmation saves it, adds a draft agent and starts only the ticked departments, each with its monthly token limit.
2. **Items with their own details.** `products.details` (bedrooms, mileage, course length) and `products.availability` (available, reserved, sold).
3. **Wishes.** "3 bedroom in Lekki under 5m" becomes one open wish per customer (`sales_wants`), added to by later messages for 14 days.
4. **Matching.** Only items that fit completely count as a fit. A detail that is not saved is not known, never a fit. If nothing fits, the reply says so and names the one thing that differs in the nearest items.
5. **Bookings.** Free times come from opening hours, length, places at the same time, notice and closed days. The set-up row is locked, so two people never get the last place.
6. **Follow-up.** A reminder the day before, a message after a visit or a missed one, moves and cancellations by staff, and items that came in or changed for people who asked in the last 90 days (at most one message in 3 days, never the same item twice).
7. **Deals.** A real booking opens a deal at the saved price; "came" moves it on. Practice never does.

## Rules
- **Every message waits for one yes** (`prepared_work`, manager role). The "follow up" switch does not cover these messages. Do not widen automatic sending.
- Prices, details and times are read again at the yes. If they changed, the step is dropped and prepared again from what is true now (`AGAIN`).
- "The second one" is read only from the last list Torch sent, only when every word is known, and not after a person wrote something else.
- What is *not* wanted ("not in Lekki"), cancellations, discounts, refunds and health questions go to a person. Words that were not understood are shown to the person who approves.
- Health and finance (`matching: false`) only arrange times. This is enforced on the server. Those businesses need expert review before real use.
- Practice chats, wishes and bookings are kept apart and never counted.
- Someone who unsubscribed, or who is waiting for an answer, gets no follow-up.
- Agents may find items, see free times, write down a wish and prepare a booking (`src/agents/tools-selling.ts`). They do not book, write to customers, mark items sold or change prices.

## Not done
- Hotel nights, several staff calendars, calendar sync, item photos in replies, importing details from a list, negotiation, commission and instalments.
- English and some Pidgin only. A sentence that is not in the word list needs the owner to choose the kind of business.
- Tested with simulated WhatsApp only.

Tests: `tests/unit/sales-read.test.ts`, `tests/integration/sales-engine.test.ts`, E2E T54.
