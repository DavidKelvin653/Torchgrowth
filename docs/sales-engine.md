# Sales engine

One engine for any kind of business. An industry is a set of starting values (`src/sales/presets.ts`), never separate code.

## What it does
1. **Set-up from one sentence.** `/sales` reads "I run a car dealership in Abuja" by known words, without AI. 17 kinds of business have a preset; anything else starts as "other" with its own details. The owner sees everything first. One confirmation saves it, adds a draft agent and starts only the ticked departments, each with its monthly token limit.
2. **Items with their own details.** `products.details` (bedrooms, mileage, course length) and `products.availability` (available, reserved, sold).
   **A whole list** (`/sales?v=items`, `src/sales/list.ts` reads, `src/sales/list-save.ts` saves): a pasted list, CSV or the first Excel sheet, read on the person's own device without AI. Columns are matched to the details; an unknown column is asked about once and can become a new detail. A value that does not clearly fit stays empty and is shown with the original. The same list again changes nothing; an item without details gets them, "sold" and "reserved" follow the list, and a saved price never changes. New items are offered by themselves (after one yes) to customers who asked for exactly that.
3. **Wishes.** "3 bedroom in Lekki under 5m" becomes one open wish per customer (`sales_wants`), added to by later messages for 14 days.
4. **Matching.** Only items that fit completely count as a fit. A detail that is not saved is not known, never a fit. If nothing fits, the reply says so and names the one thing that differs in the nearest items.
5. **Bookings.** Free times come from opening hours, length, places at the same time, notice and closed days. The set-up row is locked, so two people never get the last place.
6. **Follow-up.** A reminder the day before, a message after a visit or a missed one, moves and cancellations by staff, and items that came in or changed for people who asked in the last 90 days (at most one message in 3 days, never the same item twice).
7. **Photos.** Each item has up to 10 (`item_photos`, `src/sales/photos.ts`); without any, the product's own picture is used. The first photo of each offered item follows the offer. "More pictures of the second one" prepares up to five. Each photo is its own WhatsApp message with the item's name, sent only after its text went out. The person sees the photos first and can leave them out. WhatsApp only, not email.
8. **Deals.** A real booking opens a deal at the saved price; "came" moves it on. Practice never does.

## Rules
- **Every message waits for one yes** (`prepared_work`, manager role). One exception: "Remind customers of booked times" on Today, off by default, owner only. It sends the reminder of a booked time, nothing else, between 9:00 and 19:00, ten minutes after it was prepared, once per booked time. Do not widen it.
- A reminder is checked against its booking when it leaves (moved, cancelled, passed, STOP). More than 24 hours after the customer's last message WhatsApp needs recorded service consent and the approved template `booking_reminder` (`src/sales/reminders.ts`); otherwise it waits for a person with the reason. Practice bookings never reach a real number.
- Photos: rights must be confirmed. The photos shown at the yes are the ones sent; if one was removed since, the step is prepared again. A failed upload is "not sent", never "may have arrived".
- Prices, details and times are read again at the yes. If they changed, the step is dropped and prepared again from what is true now (`AGAIN`).
- "The second one" is read only from the last list Torch sent, only when every word is known, and not after a person wrote something else.
- What is *not* wanted ("not in Lekki"), cancellations, discounts, refunds and health questions go to a person. Words that were not understood are shown to the person who approves.
- Health and finance (`matching: false`) only arrange times. This is enforced on the server. Those businesses need expert review before real use.
- Practice chats, wishes and bookings are kept apart and never counted.
- Someone who unsubscribed, or who is waiting for an answer, gets no follow-up.
- Agents may find items, see free times, write down a wish and prepare a booking (`src/agents/tools-selling.ts`). They do not book, write to customers, mark items sold or change prices.

## Not done
- Hotel nights, several staff calendars, calendar sync, videos, photos by email, negotiation, commission and instalments.
- English and some Pidgin only. A sentence that is not in the word list needs the owner to choose the kind of business.
- Tested with simulated WhatsApp and a simulated Meta server only. Photo upload and the reminder template were never tried with real WhatsApp.

Tests: `tests/unit/sales-read.test.ts`, `tests/integration/sales-engine.test.ts`, `tests/integration/sales-photos.test.ts`, `tests/unit/sales-list.test.ts`, `tests/integration/sales-list.test.ts`, E2E T54 to T56.

## The weekly briefing for the owner
`src/domain/week.ts` adds to the weekly briefing (`/briefing`, Monday at the owner's hour, or later that week after downtime; free, no AI): what was sold and fully paid, what customers asked for that nothing fits (or only at a lower price), booked times, and what Torch prepared, did after a yes and did by itself. Practice, tests and simulated messages never count, and no customer is named. Steps waiting for a yes are looked up live. It arrives inside Torch; it is not emailed or sent to a phone. Tests: `tests/integration/weekly-report.test.ts`, E2E T56.
