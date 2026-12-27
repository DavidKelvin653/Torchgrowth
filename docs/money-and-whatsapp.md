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
`src/payments/commission.ts`, `commission-messages.ts`, the sums in `src/lib/commission.ts`, migration `053_commission.sql`, Money, Commission.
- **Torch pays nobody.** There is no code that moves money. "I have paid" writes down a payment a person made outside Torch. Live payouts would need the owner's yes and a new design.
- **Rates are the owner's data**, never in the code: a percentage, or an amount for each item or each sale, for everyone, a person, a kind of item, one item, or a person with one of those. The closest wins: item, kind, person, everyone; within each, the person's own first. An amount counts only in its own currency. One sale can have its own rate.
- **Who sold it**, first match that earns commission: what a person said on the quote, the seller on the order, the person who has the customer's chat, whoever made the quote, whoever made the invoice. A manager can change it on the invoice. A sale can be shared in percent; a team that "shares every sale" is applied by itself. Each person's share is worked out on their own rate.
- Sellers, shares, rates and the moment it counts are copied to the sale with its first money. A later change never touches older sales. Sales paid before anyone was added earn nothing unless someone says so.
- **Earned** = rate on the goods after discount, without tax and delivery, in step with confirmed money less refunds (or only when all is paid, if the owner chose that). Always rounded down.
- **The ledger** (`commission_entries`) is only ever added to; the database refuses a changed amount, person or source. `syncSale` works out what each person should have and writes only the difference, so the same event twice writes nothing. A refund, a voided payment or a cancelled invoice adds a line below zero: first against what waits for approval, then what is approved, last what was paid, which comes off the next payment.
- **States:** pending (waiting for approval), approved (held back for the days the owner chose, 0 at first), payable, paid, declined. A yes is bound to the amount on the screen; if it changed, nothing is approved. A declined line can be looked at again.
- **Payments:** the amount must be exactly the chosen payable lines, refunds always come off, a double tap counts once, one line belongs to one payment, and a reference can be used once. Each adds an expense without a name. Taking one out frees its lines and removes the expense.
- **Goals:** month or quarter, money collected or sales paid in full, for each person, one person or a team together; the bonus is an amount or a percentage of what they collected. Worked out every ten minutes for this period and the three before, so a late refund takes a bonus back. Goals and teams are never edited: stop one and make another.
- **Messages:** WhatsApp or email in fixed words, only when a manager leaves "Tell them" ticked with an approval or payment, only to someone the owner says agreed, once for each event, checked again before it leaves. Outside WhatsApp's 24 hours the templates `commission_approved` and `commission_paid` must be approved by Meta. Nothing goes to the shared inbox. This is a person's yes each time, not an automatic switch.
- **Pay is private.** Managers see everyone, anyone else only themselves (`/money?view=commission`, `/mine`), with a monthly statement to print. A printed statement hides the business's own totals. Agent chats, missions and notices are read by the whole business, so `commission_overview` and the monthly notice hold no names or amounts. The expense entry does show the amount.
- Only the owner sets people, rates, teams, goals and the waiting days. A manager cannot approve, change or write down their own.
- Not built: tax on commission, rates that rise with volume, sending money.

## Payroll
`src/payments/payroll.ts`, the sums in `src/lib/payroll.ts`, migration `054_payroll.sql`, Money, Payroll. Messages to sellers and staff share `src/payments/private-messages.ts`.
- **Torch pays nobody and works out no tax or pension.** The owner adds what an adviser tells them as a deduction. "Kept back to pay on" marks money for someone else, such as a pension, and lists it for each month; paying it on is a normal expense.
- **Torch prepares every pay by itself**, by month or by week (Monday to Sunday): salary, allowances, deductions, then advances. Someone who starts or leaves inside the period gets their calendar days of it. An undecided pay stays on the list, up to twelve periods back; nothing is asked from before the person was added.
- **A yes is bound to the exact lines on the screen.** If a salary, a deduction or an advance changed, nothing is approved. Deductions above the pay are refused. "No pay" skips a period. An approved payslip never changes (the database refuses); it is taken back and prepared again.
- **Advances** are an expense on the day they were given and come off each pay, never below zero.
- **"I have paid them"** writes one payment down for the chosen people, as one expense "Salaries" without names. A payslip can be paid once only. Taking a payment out removes its expense.
- **Expenses are what really left the business**: advances when given, salaries as paid out, and kept-back money when it is paid on. So nothing counts twice.
- **Pay is private.** Only the owner sees or changes it; a manager cannot. Staff who use Torch see their own payslips (`/mine`, or Money, Payroll). The team can see the total in Expenses, so with one person on the payroll their pay can be guessed. `payroll_overview`, the pay day notice and the history hold no names or amounts.
- **Messages** in fixed words (`salary_paid`), only when the owner leaves "Tell them" ticked, only to people who agreed, checked again before they leave.
- Bank account and identity numbers are not stored on purpose.
- Not built: tax tables, pension or bank files, leave and attendance, overtime by the hour, commission inside a payslip (it has its own payment, so it is never counted twice), sending money.

## Bills and the monthly report
`src/payments/bills.ts`, `src/payments/report.ts`, the sums in `src/lib/profit.ts`, migration `055_bills_reports.sql`. Money, Expenses and Money, Report.
- **Bills** can repeat (week, month, 3 months, year). Torch makes each one a week before it is due and tells once when it is two days away or late. A person pays and taps "I paid it today", or writes a part. A payment is a normal expense that belongs to the bill; the paid amount is always the sum of those, so removing the expense opens the bill again. More than what is left is refused. The next repeating bill starts from the last amount. Torch pays nobody.
- **Sold** is every invoice in the month it was first sent, less refunds, plus shop sales that have no invoice. Drafts, quotes, tests and cancelled sales do not count, except money kept from a cancelled one. **Collected** is confirmed money less refunds, in the month of the payment (a refund lowers the month of its payment).
- **Earned** = sold, less tax written on invoices, less what the sold goods cost, less costs. A bill is a cost when it arrives, not again when it is paid; one for 3 or 12 months is shared over them. Salaries and commission are costs when paid.
- **Goods are never counted twice.** If any item in Stock has a cost, goods are a cost when sold and an expense whose name starts with stock, goods, restock or inventory is only shown. If none has, buying them is the cost. An old sale without a cost uses the one in Stock now. Sales without any cost are named on the page.
- **"Owner took out"** (any name starting with owner or drawings) leaves the business but is not a cost.
- **You owe** = bills left, approved pay and approved commission not paid yet, as they stood at the end of that month.
- Currencies are never added together. Finished months are compared with the one before, with the biggest reason. A month that is not over is never compared.
- **The report makes itself** from 7 in the morning on the 1st. `month_reports` keeps what it said; the page always works it out again and says so when the result changed later.
- **Only the owner sees it**, also as a file: it holds what goods cost and unpaid pay. The notice holds no figure. Agents get `bills_overview` (bills, no profit).
- An expense that belongs to payroll or commission is taken back there, not in Expenses.
- Not built: lost or damaged stock, loans, wear of equipment, income tax, bank statements, kept-back pay still to be passed on (listed in Payroll), sending the report by email or WhatsApp.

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
