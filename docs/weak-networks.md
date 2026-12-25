# Weak networks, small phones and the Today page

**Pressing again never does it twice.** For daily actions (`src/lib/once-paths.ts`) the browser gives each press a key. If no answer arrives, the next press with the same content carries the same key, and the server (`src/lib/once.ts`) returns the first answer. A refusal can be corrected and sent again. If Torch stopped half-way, it says so and does not repeat by itself. Keys and answers are deleted after a day, and are left out of "Download everything" because the records themselves are in it.
- Never add a route to that list if its answer holds a key, a password or a secret link. For other actions the message says to check first.
- Agents and background jobs do not use this. They keep their own protection.

**What was typed is kept** on the phone for 7 days: new orders, new invoices, counter sales, new customers and chat replies (`useDraft`). Changes to a record that already exists are not kept, because it may have changed since. Signing out removes everything kept. Nothing loaded from the server is stored. Do not use `useDraft` for passwords or keys.

**Offline**, a bar stays on screen. Nothing is sent by itself when the connection returns: the person presses the button.

**Today** shows decisions, unmatched payments, unclear messages and promises under "Needs you", then orders, chats and unpaid invoices. An invoice of an order that is on the page is not listed again. Practice records are labelled and never counted.

**Measured** 25 Dec 2026 on a production build at 360 px, with simulated slow 3G (400 kbit/s, 400 ms), four pages loading at once in separate browsers: first visit about 5 seconds and 207 to 232 KB, next visits under 1 second and about 17 KB. The server was on the same machine, and no real phone or Nigerian network has been tested.
