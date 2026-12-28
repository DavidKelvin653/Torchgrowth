# Privacy, retention and deletion

Nothing here is legal advice, and nothing has been reviewed by a lawyer. A qualified adviser for Nigerian data protection must read both notices before Torch is sold. Torch must never say that a business "complies with the law".

## What is stored
- **People with an account:** email, Argon2id password hash, settings, sign-in sessions, an audit log with secrets removed.
- **Customers of a business:** name, phone, email, address, measurements, consents, chats with pictures and voice notes, orders, bookings, invoices, payments, form answers. The business decides why; Torch keeps it for them.
- **Connected services:** keys and tokens, encrypted (AES-256-GCM, key outside the database).
- **Where:** PostgreSQL and the private file folder. Files are served only to signed-in members of that business.

## Pages
- `/privacy/<business>`: the notice of one business. `src/lib/privacy-text.ts` writes a draft from what is really connected; the owner reads, changes and publishes it under Settings, Customer information. Invoices link to it, and a website made afterwards uses it as its privacy link (only on https).
- `/privacy`: the notice of Torch itself. Publishing asks for the name of the adviser who read it. Until then the page says it is not published, and sign-up does not link to it.
- Every published text stays in `privacy_notices`. The text is shown as plain words; it can hold no link or HTML.
- When connected services or clean-up times change, the page tells the owner that the published text no longer fits. It never changes a published text by itself.

## Clean-up (`src/domain/retention.ts`, worker `retention_tick`, every night)
- Off until the owner of the business switches it on. Suggested: pictures and voice notes 1 year, messages 2 years, people who never bought 3 years. These are suggestions, not legal periods.
- The first run is 7 days after switching on, and again 7 days after any time is made shorter. Switching off stops it at once.
- Never touched: orders, invoices, payments, and anyone with an open order, invoice, dispute, booking, ticket, deal or chat. People who ever bought, business partners and people with bookings are never removed as "never bought".
- No agent has a tool for it. Do not add one: what is removed cannot come back.

## Erasing one customer (`eraseContact`, `src/domain/forget.ts`)
- Removes the person, chats, files, form answers, waiting list entries, what agents remember, and their name, phone and email in Arena chats, missions, approvals, notices and briefings. Texts are searched for the full name only. If another customer has the same name, only phone and email are searched for.
- Stays: invoices, orders and payments without the link to the person (their notes and item texts are not searched), and the address on the STOP list, so that nobody writes to them again.
- Not found: a nickname, a first name alone, or a name spelled differently.
- `tests/integration/privacy.test.ts` looks through every table with a `workspace_id` for leftovers.
- **Export this person's data** gives a JSON copy with chats, messages, orders, invoices, bookings and forms.

## Deleting more
- Disconnecting an account deletes its tokens and asks the service to revoke them.
- Deleting a business (Settings, Danger zone) removes its data, media and chat files. Nothing already published on a social network is deleted there.

## Backups
Erased information stays in older backups until they are replaced: about a week on the server, about two weeks in outside storage. **After a restore, erase again** everyone who was erased since that backup: the clean-up does its part the next night, but single erasures must be repeated by hand.
