# Fashion pack (stage 6)

Built and tested with simulated data. No fashion business has used it yet, so the Yes test (three businesses complete the full path without custom code, two still use it weekly after 30 days) is **not passed**.

## What it adds
Set up at `/orders/fashion` by a manager (`src/orders/packs.ts`, tables in `migrations/036_fashion_pack.sql`).
- Stages between Confirmed and Ready, in the owner's own words (`open_orders.step`), and a usual deposit filled in on new orders.
- A promised date per order (`ready_by`). It becomes the due date of the balance and moves with it. If the order is finished late, the balance is due from that day.
- 8 quick replies for the inbox, 6 WhatsApp messages as drafts, a draft agent (Fashion Desk) and a Fashion website type with an order form.
- Customer measurements (`customer_measurements`), three example orders, and `/today`: late, due in 3 days, chats, deposits, ready to hand over.

## Rules
- Adding the pack sends nothing and switches nothing on. Reminders, templates, the agent and the website each wait for the owner. Saving again changes only stages and deposit.
- Reminders before the promised date stop once the deposit is in, until the order is ready.
- "Tell the customer" is a person's tap (manager). The server refuses if the order changed since the text was shown, or if the same thing was sent in the last hour. Practice orders never reach a real person.
- Measurements and team notes are never given to agents or shown to the customer. The log keeps only how many were saved. Both go when the customer is erased, and measurements are in the export.
- Example orders have `sample_name`, are always practice (database check), use numbers `SAMPLE-n`, have no customer, move no stock and count in no figure. Removing them removes their papers too.
- The agent reads orders and stock and prepares replies. It never prices custom sewing, promises a date or says a payment arrived.

## Not done
- No picture attached to an order (style references stay in the chat).
- Not tested: real WhatsApp approval of the three order messages, real customers.
