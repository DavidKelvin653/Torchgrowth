# Torch Growth: improvements for a full market fit

**Date:** 24 December 2026
**Build on:** branch `dream-engine` (reviewed at commit `56d8e5e`)
**Replaces:** the "Torch Growth version 1 build spec", which was written from `main` and missed Dream Engine

## The goal

Torch Growth gets a "yes" when a small business can use it to win a customer, take an order or booking, get paid, and keep track of stock, all with real customers and real money.

Built is not enough. Each area counts only when its **Yes test** passes live. Simulated messages and test payments do not count.

| Area | Now | What turns it into a yes |
|---|---|---|
| WhatsApp replies, orders, follow-ups | Partial | Part 1 |
| Invoicing and payment reminders | Missing | Part 2 |
| Lead capture and booking | Partial | Part 3 |
| Inventory and sales tracking | Partial | Part 4 |
| Industry-specific tools | Partial | Part 5 |
| Ready to sell | Not yet | Part 6 |
| Better than the alternatives | Not proven | Part 7 |

## Keep and reuse

Do not rebuild these. Extend them.

| Need | Already in Dream Engine |
|---|---|
| Staff access | Owner, Manager, Editor and Viewer roles, denied by default |
| Daily summary | Briefings |
| Finding missed money | Opportunity Radar and Revenue Doctor |
| Approvals and automation limits | Guardian, proposals and autonomy levels |
| Results | Impact |
| Web lead capture | Websites, pages and forms |
| Industry starting points | Nine draft starter agents |
| Customer records | Contacts, consent, deals, inbox and tickets |

New migrations start at `029`. Add no second database, agent framework or job system.

---

## Part 0. Before building

- [ ] Make the GitHub repository private. The backup job refuses to run while it is public.
- [ ] Run the production backup until it reports `BACKUP VERIFIED`.
- [ ] Check `APP_BASE_URL` and the other settings in `docs/production-release.md`.
- [ ] Merge `dream-engine` into `main` only after that. Merging deploys to Railway automatically.
- [ ] Start Meta business verification and get a dedicated WhatsApp number.
- [ ] Open or confirm the Paystack business account.
- [ ] Choose one of your brands for the first live test.

---

## Part 1. WhatsApp that works with real customers

### 1.1 Live connection
- [ ] Send and receive through the WhatsApp Cloud API with one real number.
- [ ] Submit templates to Meta and sync their approval status.
- [ ] Receive text, images and voice notes.
- [ ] Store each incoming message once, using Meta's message ID.
- [ ] Outside the 24-hour customer window, allow approved templates only.

### 1.2 Safe automatic replies
Dream Engine always asks before sending a message. Keep that rule, with one narrow exception.

An automatic reply is allowed only when **all** of these are true:
- [ ] The customer wrote first and the 24-hour window is open.
- [ ] The question is about price, location, opening hours, availability or how to pay.
- [ ] The answer comes from a fact the owner has verified in Business DNA, or from live stock or booking data.
- [ ] The owner has switched on that question type. All are off by default.
- [ ] The daily limit has not been reached and the emergency stop is off.

Complaints, refunds, discounts, health questions, threats and payment disputes always go to a person. A customer can ask for a person at any time.

### 1.3 Missed-enquiry rescue
- [ ] Flag a customer message with no reply after 15 minutes in business hours. The owner can change the limit.
- [ ] Alert the assigned person, then the owner.
- [ ] Prepare a reply for one-tap sending before the window closes.
- [ ] Follow up once with a quiet lead. Any further follow-up needs approval.

### 1.4 Orders inside the chat
- [ ] Let staff turn a chat into an order: items, quantity, delivery address and total.
- [ ] Send the customer a summary to confirm.
- [ ] Track an order as new, confirmed, paid, ready, delivered or cancelled.

`commerce_orders` currently accepts only paid, refunded and cancelled orders. Use a separate table for open orders, then create the commerce order once payment is confirmed. This keeps existing revenue figures correct.

### 1.5 Voice notes
- [ ] Transcribe the voice note, show the text beside the audio, and draft a reply.
- [ ] Mark uncertain words. Ask the customer to confirm amounts, dates and addresses.
- [ ] Never reply automatically from an unclear transcript.
- [ ] Test Nigerian English and Pidgin with at least 20 speakers.

### 1.6 Message costs
Since 1 October 2026, Meta charges per message for replies inside the 24-hour window too.
- [ ] Record the cost of each message.
- [ ] Show cost per chat, per sale and per month.
- [ ] Combine short replies into one message.
- [ ] Let the owner set a monthly limit, with a warning at 80%.

**Yes test:** 50 real customer messages with none lost or duplicated, STOP respected, and no invented price across at least 200 test questions.

---

## Part 2. Invoices, payments and reminders

This is the only area that is fully missing, and the most valuable one to add.

### 2.1 Invoices and quotes
- [ ] Create an invoice from a chat, order, deal, booking or blank form.
- [ ] Turn an accepted quote into an invoice.
- [ ] Support deposits, part-payments, discounts, delivery fees and optional tax.
- [ ] Use these states: draft, sent, part-paid, paid, overdue, cancelled and refunded.
- [ ] Lock the items once sent. Corrections create a new version.
- [ ] Store amounts in kobo, as whole numbers.

### 2.2 Paystack
- [ ] Each business connects its own Paystack account. Its money never passes through TorchCo.
- [ ] Send a payment link on WhatsApp. The next link asks only for the balance.
- [ ] Verify the `Paystack-Signature` header and reject events more than 300 seconds old.
- [ ] Support the older `X-Paystack-Signature` header until Paystack stops sending it.
- [ ] Save each event once, return 200 quickly, and process it in the worker.
- [ ] Confirm the transaction with Paystack before marking anything paid.
- [ ] Recheck open payments on a schedule in case an event never arrives.
- [ ] Review WorkBridge's Paystack code first. Reuse only what has passing tests.

### 2.3 Payment proof
A screenshot or bank alert never marks an invoice paid.
- [ ] Show **Confirmed by Paystack**, **Not confirmed** or **Needs review**.
- [ ] Match the reference, amount and currency. Send mismatches to a review list.
- [ ] Let the owner record cash or a direct transfer, labelled "Recorded by owner" with name and time.
- [ ] Send a receipt with a link that shows its live payment status, without private details.

### 2.4 Reminders and promises
- [ ] Remind the customer one day before the due date, on the day, and three days after. The owner can change this.
- [ ] Stop once the invoice is paid, cancelled or disputed.
- [ ] Spot promises such as "I'll pay on Friday". After the owner confirms the date, follow up then.
- [ ] Respect consent, STOP, quiet hours and message limits.

### 2.5 Records
- [ ] Show who owes what and for how long.
- [ ] Record simple expenses and show money in, money out and the difference.
- [ ] Export invoices, payments and expenses for an accountant.

**Yes test:** 10 real payments matched correctly, including one part-payment and one refund. Fake, repeated and wrong-amount events never mark an invoice paid. No reminder goes out after payment.

---

## Part 3. Lead capture and booking

### 3.1 Lead capture
- [ ] Send website form, WhatsApp and social enquiries to one lead list.
- [ ] Add a WhatsApp button to Dream Engine pages that records which page the customer came from.
- [ ] Merge duplicates by phone or email, with the owner's approval when unsure.
- [ ] Assign each lead to a staff member and set a reply target.

### 3.2 Booking
- [ ] Set services, duration, price, staff, opening hours, breaks and holidays.
- [ ] Show only times that are really free.
- [ ] Hold a time while the customer pays a deposit, then release it if unpaid.
- [ ] Prevent double booking in the database, not only on screen.
- [ ] Confirm the booking and send reminders on WhatsApp.
- [ ] Let customers reschedule or cancel under the owner's rules.
- [ ] Track no-shows and offer freed times to a waiting list.
- [ ] Add a booking block to the page builder.
- [ ] Sync with Google Calendar.

**Yes test:** 20 real bookings with no double booking. Two people choosing the same time at once always leaves one booking.

---

## Part 4. Stock and sales tracking

Keep it simple. Leave out warehouses and purchase orders.

- [ ] Track products by size, colour or other option, with quantity, price and cost.
- [ ] Reserve stock when an order is confirmed, reduce it when paid, and return it when cancelled or refunded.
- [ ] Record every change with the reason, person and time.
- [ ] Prevent two customers from buying the last item.
- [ ] Alert the owner when stock is low, and suggest when to reorder.
- [ ] Support a quick stock count from a phone.
- [ ] Record walk-in sales in a few taps, so the figures cover the whole business.
- [ ] Show best sellers, slow items, sales by staff member and estimated gross profit.
- [ ] Feed real stock into automatic replies, Radar and Revenue Doctor.

**Yes test:** after 30 days of real use, recorded stock matches a physical count for at least 98% of items, and every difference can be traced.

---

## Part 5. Complete industry packs

Dream Engine's starters are draft agents. A full pack also sets up the work around the agent.

Every pack includes:
- [ ] Ready message templates and quick replies
- [ ] Order or booking stages that match how the business works
- [ ] Invoice and reminder defaults
- [ ] A tested agent with clear limits
- [ ] A page and form
- [ ] A home screen showing the few numbers that matter
- [ ] Sample data that is clearly labelled and easy to remove

### Build in this order

| Pack | Complete path | Needs |
|---|---|---|
| 1. Fashion vendors | Enquiry, size and colour, deposit, balance, delivery | Parts 1, 2 and 4 |
| 2. Salons and spas | Enquiry, booking, deposit, reminder, repeat visit | Parts 1, 2 and 3 |
| 3. Schools and training centres | Enquiry, application, fee invoice, instalments, reminders | Parts 1 and 2 |

Leave clinics until later, because they bring sensitive health records and stricter duties.

**Yes test:** three businesses in the same industry complete the full path without custom code, and at least two still use it every week after 30 days.

---

## Part 6. Ready to sell

- [ ] **Sign-up:** create an account without the command line.
- [ ] **Guided setup:** connect WhatsApp and Paystack, add products or services, and send a first invoice.
- [ ] **Import:** bring in customers and products from Excel, CSV or phone contacts. Read a price list or notebook photo, then let the owner check it.
- [ ] **Plans and billing:** subscriptions, usage limits, failed-payment handling and cancellation. Built and tested only with a simulated Paystack; off until the owner starts it (`docs/billing.md`).
- [ ] **Simple screen for daily work:** New enquiries, Unpaid invoices, Today's orders or bookings, and Needs you. Built: the Today page, without bookings.
- [ ] **Weak networks and small phones:** usable at 360 px wide and on slow 3G. Drafts survive a lost connection. Built and measured on simulated slow 3G only (`docs/weak-networks.md`).
- [ ] **Assigned chats:** some staff should see only their own customers. Built: the "Own customers" role, enforced on the server (`docs/access-and-export.md`).
- [ ] **Data protection:** (built: full download, privacy notices, export, deletion, clean-up rules; open: review against Nigerian law by a qualified adviser)
- [ ] **Reliability:** tested backups that include uploaded files, monitoring, error alerts and a status page. (built, `docs/reliability.md`; open: outside storage and an outside monitor set up by the owner, a first real night in production, alerts on a real phone)
- [ ] **Support:** (built; the owner still has to enter the number and answer time) a help guide, WhatsApp support line and a clear response time.
- [ ] **Real AI testing:** (first run done with Google Gemini, `docs/live-ai-test.md`; open: paid key, whole missions, voice and pictures, real businesses) measure quality, speed and cost with a live model.

**Yes test:** a new business owner sets up and sends an invoice in under one hour without your help.

---

## Part 7. What makes it better than the rest

These build on Dream Engine, so they are harder to copy than another chatbot.

1. **Naira Recovered.** Show payments confirmed within seven days of a rescue or overdue reminder, with the chat and payment as evidence. Count each payment once, subtract refunds, and label it "paid after follow-up", because timing alone does not prove the cause.
2. **Money Finder.** Combine Radar, unpaid invoices, missed chats, abandoned carts and late regulars into one list, ranked by likely value. Each item has one action ready to approve.
3. **Morning brief that acts.** Extend Briefings with money confirmed, money owed, chats waiting and one best action, approved from the message itself.
4. **Run the business from WhatsApp.** The owner types or says "Invoice Ada ₦25,000", checks the preview, then confirms.
5. **Trust that is earned.** Use Agent Academy to suggest more automation only after a good record. The owner decides and can reverse it at once.
6. **Learns the business.** Turn the owner's corrections into suggested facts that apply only after approval.
7. **Speaks to customers naturally.** Pidgin first, then Yoruba, Hausa and Igbo, each tested by native speakers.
8. **Fake payment protection.** Make verified payment status visible to every staff member, so goods never leave because of a false alert.

**Yes test:** in the pilot, confirmed payments after follow-up exceed the customer's Torch Growth fee for at least 3 of 5 businesses.

---

## Data to add

Check existing tables first, and extend them where that is cleaner.

| Group | Tables |
|---|---|
| Payments | `payment_accounts`, `quotes`, `invoices`, `invoice_items`, `payments`, `payment_events`, `invoice_reminders`, `payment_promises`, `expenses` |
| Orders and stock | `open_orders`, `open_order_items`, `product_variants`, `stock_movements`, `stock_reservations` |
| Booking | `services`, `staff_hours`, `bookings`, `booking_holds`, `waiting_list` |
| Messaging | `auto_reply_rules`, `message_costs`, transcript fields on inbox messages |
| Results | `recovery_events` |
| Plans | `plans`, `subscriptions`, `usage_records` |

## Rules that never change

1. AI never confirms a payment, changes a price, gives a discount or issues a refund.
2. An unclear send or payment result is checked, never blindly repeated.
3. One brand can never see another brand's customers, money or credentials.
4. Simulated activity never appears in real results.
5. The emergency stop halts all automatic messages, while incoming messages and payments keep recording.
6. The WhatsApp assistant serves the business only. Meta does not allow general-purpose chatbots there.
7. Every new endpoint goes through Dream Engine's role checks, and every agent action through Guardian.

---

## Build order

Finish each stage's Yes test before starting the next.

| Stage | Work | Result |
|---|---|---|
| 0 | Part 0 | Dream Engine is safely live |
| 1 | 1.1, 1.3, 1.6 | Real WhatsApp conversations |
| 2 | Part 2 | Real confirmed payments |
| 3 | Naira Recovered, Money Finder, morning brief | Proof of value |
| 4 | **Paid pilot with 3 to 5 fashion vendors, set up by hand** | **Start charging here** |
| 5 | 1.2, 1.4, 1.5 and Part 4 | Orders, stock and safe automation |
| 6 | Fashion pack, then Part 6 | Customers can join by themselves |
| 7 | Part 3 and the salon pack | Booking |
| 8 | School pack and the rest of Part 7 | Wider market |

**Do not wait for stage 8 to sell.** Charge at stage 4, and let pilot customers change the order of everything after it.

Pause new social publishing, SEO, affiliate and website features until stage 4 is complete. The owner lifted the pause for agent features on 25 Dec 2026: "Automation comes first". Built since then: `docs/automation.md`.

---

## The final yes

The answer becomes "yes, it fully fits" when every box is ticked:

- [ ] Part 1: WhatsApp Yes test passed live
- [ ] Part 2: payments Yes test passed live
- [ ] Part 3: booking Yes test passed live
- [ ] Part 4: stock Yes test passed live
- [ ] Part 5: one industry pack Yes test passed live
- [ ] Part 6: a new owner sets up without help
- [ ] Part 7: customers get back more than they pay
- [ ] At least 3 of 5 paid pilot customers renew

The first five prove that the product fits the matrix. The last three prove that people want to keep paying for it. The targets are proposals to test in the pilot, not market forecasts.

## Sources

- Torch Growth repository, branch `dream-engine`: `docs/dream-engine.md`, `docs/production-release.md`, `docs/messaging.md`, `BUILD_STATUS.md`
- WhatsApp reply charges: https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/non-template-messages
- WhatsApp Business Solution Terms: https://www.whatsapp.com/legal/business-solution-terms?lang=en
- Paystack webhooks: https://paystack.com/docs/v2/developer-tools/integration/webhooks

Recheck provider rules and prices before each stage goes live. Nigerian WhatsApp rates still need confirming.
