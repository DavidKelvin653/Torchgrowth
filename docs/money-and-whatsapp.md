# Money and WhatsApp

Stages 1 and 2 of `docs/full-fit-spec.md` (parts 1.1, 1.3, 1.6 and 2). **Everything here was tested only against simulated Meta and Paystack servers.** Neither Yes test has been run: both need live accounts, real customers and real money.

## Rules in the code
- An invoice counts money from two sources only: Paystack's own answer about a transaction, or a manager who recorded cash or a transfer under their own sign-in. Webhook contents, screenshots, chats and agents never mark anything paid. No agent tool confirms, records, refunds or reviews a payment, and none can set a price.
- Amounts are whole numbers in the smallest unit (`src/lib/minor.ts`).
- One function (`settle` in `src/payments/payments.ts`) changes an invoice's paid state, by adding up its confirmed payments.
- A sent version is locked by a database trigger. A correction is a new version, and the customer keeps the old one until it is sent.
- Test invoices take only test payments, never message a real person, and are left out of every total, order and export.
- An unclear result is never repeated. Payments stay open and are checked again; messages become `unclear` and a person decides.

## Paystack
- Each brand saves its own secret key (owner only, encrypted, never shown again) under Money, Payment settings. The page shows the webhook address to paste into Paystack.
- `POST /api/payments/webhooks/<account id>`: checks `Paystack-Signature` (300-second limit, several signatures allowed) or the older `X-Paystack-Signature`, saves the event once, answers 200. The worker then asks Paystack's API.
- `payment_checks` runs each minute: open payments are asked about more often at first, then less, and abandoned after 7 days. Refunds of the last 90 days are checked daily.
- Wrong amount, currency, mode, a cancelled invoice or a second payment goes to **Needs you** on the Money page.
- Refunds are made in Paystack. Torch finds and shows them.
- A fully paid invoice creates one store order, so Impact and attribution include it once. A full refund updates it. A part refund shows on the invoice but does not lower the order's revenue yet.

### To confirm with a Paystack test account
Signature header format, the `refund` list filter by transaction, refund event field names, `domain` in the verify answer. They come from Paystack's documentation found through search; the site itself was not reachable from the build environment.

## Paying in parts
- An invoice or quote can hold agreed parts: dates and amounts after an optional deposit (`plan` in the version's content, `src/lib/instalments.ts`). Torch fills in equal parts from a number, a first date and "every week, two weeks or month"; the owner can change any of them. The deposit and the parts must add up to the total. There is no interest, no late fee and no extra charge anywhere.
- The parts are locked with the sent version and change only when a corrected version is sent. An accepted quote carries them to its invoice.
- `invoices.plan` holds running totals: by this day, this much must have been paid. So a payment of any size covers the earliest parts first, and nobody ticks parts off by hand. `settle` moves `due_on` to the first part not covered yet, also backwards when a wrong record is taken out.
- The customer's page lists every part as paid, late or coming. It asks for all that is due by today and at least the next part, or lets them pay everything. The server works the amount out.
- Reminder days count for each part. A reminder names only what is due by then, and one that is waiting is stopped as soon as money comes in, because its amount is no longer right.
- Late money counts late parts only (`invoice_parts` in the database). Counted as a sale only when fully paid, like every invoice.
- Agents may draft equal parts with `invoice_draft` when someone asked for them. `invoice_send` names every date and amount in its approval. No agent changes parts that were sent.
- Not built: interest, credit checks, automatic card charges for parts, and holding goods or papers back until the last part.

## Commission
`src/payments/commission.ts`, migration `053_commission.sql`, Money, Commission.
- The owner adds who earns commission (someone from the team, or a person who does not use Torch) and a percentage. Nothing else is needed: Torch finds who made each sale.
- **Who sold it**, first match that earns commission: what a person said on the quote, the seller on the order, the person who has the customer's chat, whoever made the quote, whoever made the invoice. A manager can change it on the invoice, also the percentage of that one sale.
- Seller, percentage and the moment it counts are copied to the sale with its first money. A new percentage, a chat given to someone else or a changed setting never touches older sales. Sales paid before a person was added earn nothing unless someone says so.
- **Earned** = percentage of the goods after discount, without tax and delivery, for confirmed money less refunds. It counts when all is paid, or with each payment if the owner chose that. Everything is worked out from the payments each time, so a refund lowers it by itself, also below zero after a payout.
- **Torch pays nobody.** "I have paid" writes a payout down, never above what is owed, and adds an expense without a name. It can be taken out again, with its expense.
- **Pay is private.** Managers see everyone, anyone else only themselves (`/money?view=commission`, `/mine`). Agent chats, missions and notices are read by the whole business, so `commission_overview` and the monthly notice hold no names or amounts. The expense entry does show the amount.
- Only the owner sets people and percentages. A manager cannot change their own sales or write down their own pay.
- Not built: levels, targets, splitting one sale between people, tax on commission, bank transfers.

## Reminders and promises
Off until the owner switches them on. Days before, on, and after the due date can be changed. Paystack is asked first, and the invoice is checked again at the moment of sending. Paid, cancelled, disputed and STOP all end reminders. "I'll pay on Friday" is found by fixed rules (`src/lib/promise-date.ts`), and only suggests a date until a person confirms it.
Outside WhatsApp's 24-hour window, the templates `invoice_sent`, `invoice_reminder` and `payment_receipt` must be approved. Messages, Templates adds them as drafts.

## WhatsApp
- Each incoming message is stored once, by Meta's message ID. Pictures and voice notes are fetched by the worker from Meta's own servers (16 MB limit) into `ASSET_ROOT/inbox`, shown to members only, and erased with the customer. Voice notes are not transcribed yet (part 1.5).
- Sending claims the message, sends it, then saves the result, so a crash can never send twice.
- Quick replies to the same chat within two minutes are joined into one message if the first has not left yet.
- Templates are submitted to Meta from the app, and their status is read every hour.
- **Waiting customers:** after 15 open minutes a notice names the assigned person, after 30 one is addressed to the owner, and one more comes two hours before the 24-hour window closes. Notices are inside the app only. The one-tap reply is a fixed holding sentence, not an answer.
- **Check-in:** one message to a quiet new customer, only if the owner switches it on.
- **Costs** are the owner's typed prices times messages sent; Meta's webhooks correct the price group. Warning at 80% of the monthly limit, nothing more is sent at 100%.

## Not built
Automatic answers (1.2), orders inside the chat (1.4), transcription (1.5), invoices from bookings (no bookings yet), currency conversion, and any use of WorkBridge's Paystack code (that repository is not available here).

## What the agents can do with it
These are extra tools for the existing agents, in `src/agents/tools-money.ts`. All of them go through the Guardian.

| Tool | Agents | Runs |
|---|---|---|
| `money_overview`, `invoice_list`, `invoice_details`, `customers_waiting` | Commander, Tracker, CRM, Sales, Commerce, Support, WhatsApp, as each needs | By itself (read) |
| `invoice_draft` | Sales | By itself from Assistant level up. Uses saved product prices only; it has no field for a price, discount, tax or delivery fee. |
| `invoice_send`, `invoice_remind` | Sales | Only after a person approves, at every autonomy level. The approval names the invoice, customer and amount, and nothing goes out if one of them changed. |

- The Radar proposes missions for overdue invoices, unanswered quotes and customers waiting over two hours (three or more). They are low risk, so Executive level may start them by itself; the sensitive steps inside still ask.
- The briefing shows payments confirmed, money owed and late, payments to check and customers waiting.
- Test invoices and simulated chats never count in either.

## Proof of value (stage 3)
- **Paid after follow-up** (`src/domain/recovery.ts`, Money tab). A follow-up is marked on the message when it is queued: a reminder after the due date, the first reply to a customer whose wait raised an alert, or the one automatic check-in. A confirmed payment counts if it came within seven days after one of these was really sent. Each payment counts once, for the last follow-up before it, minus refunds, with Paystack's and hand-recorded money shown apart. Test payments, simulated messages and unclear sends never count. Timing does not prove the cause, so nothing may say "earned by Torch".
- **Money Finder** (`src/domain/money-finder.ts`, Money tab "Find money"). Late invoices, unanswered quotes, waiting chats, late regulars, unfinished orders and Radar missions in one list with one action each. The weights in `WEIGHT` are our starting rule, not measured. "Not now" hides an item for 7 days; writing on your own WhatsApp hides it for 3. Late regulars and unfinished orders appear only with marketing consent; STOP is always respected.
- **Morning briefing** shows the first item with its button, looked up when the page opens. The notification names it. The briefing lives inside the app; it is not sent by WhatsApp or email.
- Agents read the list with `money_finder`.
