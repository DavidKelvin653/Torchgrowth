# Automation: Torch prepares, a person says yes

Code: `src/domain/prepared.ts` (all of it), `src/messaging/order-reader.ts` (orders without AI), `/api/work`, migration 042. Shown on Today and in the chat as "Ready for your yes".

**From a chat.** The worker job `prepare_chats` looks each minute at waiting chats whose newest message is at least 20 seconds old, and prepares one step for that message:
- An order, at saved prices, when every word is understood and each part names exactly one item. If stock is short, a reply that says so.
- An answer to a plain question, also when that automatic answer is switched off, because a person sends it.
- "Customer said yes", when a short yes follows the only open order summary of the last 7 days.
- Complaints, payments, refunds, pictures and requests for a person are never prepared.

**Along the sale.** The job `follow_sales` runs every 5 minutes and prepares: news that an order is due for fitting, ready or on its way; one question when a summary has no answer after 24 hours; a payment reminder when the owner's own schedule is off or could not send (at most five, three days apart, never during a dispute or promise); and a weekly list of what to buy. A step that is no longer true disappears.

**One tap.** Preparing changes nothing else. Approval needs a manager and reads everything again: a newer message, another price or too little stock refuses it. An approved step runs once. If Torch stops in the middle it is marked unclear and the owner is told to check, never repeated. If the message cannot go out, the record stays and the text can be sent from the owner's own WhatsApp.

**Two switches, both off until the owner turns them on** (Today, owner only):
- *Follow up on orders*: sends the order news and the one question by itself, in fixed words, 9:00 to 19:00, ten minutes after the step appears, at most 50 a day, once each. Steps that were waiting before the switch stay with a person. If a message could not go out, the step stays with the reason.
- *Let AI read customer chats*: only for messages the records cannot read, at most 200 readings a day, inside the AI budget. The chat goes to the owner's AI provider, without the phone number. The answer can only name items on the list, quantities, an address that stands in the chat, or a short reply. A reply with an unknown figure, an unsaved amount of money, a link, a discount, a refund or a confirmed payment is dropped.

**Never here:** confirming a payment, changing a price, a discount, a refund. Emergency stop halts preparing, approving and sending. Practice chats make practice orders.

Agents read the list with the tool `prepared_work` and cannot approve it.

**WhatsApp templates.** After 24 hours without a message from the customer, WhatsApp needs an approved template. "Add WhatsApp templates for invoices" now adds the order messages too, including `order_waiting`.

**Tested** with a simulated WhatsApp channel and a simulated model only. How well a real model reads real chats is not known yet.
