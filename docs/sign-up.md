# Sign-up, guided set-up and lists

**Who can join.** Only someone with a link made by the owner of this installation (People, "New businesses"). There is no open sign-up, because Torch sends no email of its own yet and could not check an address. A link has a number of places and an end date, can be stopped, and only its hash is stored. Code: `src/domain/signup.ts`, tables in migration 037.

**What is made.** A `member` user (never an installation `owner`), one workspace, its membership and a `workspace_setup` row, in one transaction. "I sew or sell clothes" also adds the fashion pack: drafts and defaults only. Nothing is sent.

**Businesses that joined by themselves are guests on this server** (`src/lib/tenancy.ts`): no installation settings or installation-wide activity log, no use of the owner's paid AI model, and only the AI companies' own addresses for their own key, because a free address could point inside the server. Add new installation-level routes to `INSTALLATION` in `src/lib/roles.ts`.

**Three steps** (`/start`, `src/domain/setup.ts`): what you sell, where customers pay, the first invoice. They call the same functions as the normal pages. The first invoice is made once however often the button is pressed, and the person shares it. `workspace_setup.first_invoice_at` gives the minutes it took, for the one-hour test in the spec.

**Lists** (`/import`, `src/lib/intake.ts`): pasted text, CSV, .xlsx and phone contacts (.vcf, or the phone's own picker on Android Chrome). Files are read in the browser and never uploaded. A line with two prices, a range or no price is left blank for the person; never guess. Existing items and customers are left alone, so sending a list twice is safe. Importing a customer is never permission for marketing.

**Forgotten password.** The installation owner makes a link that works once within 24 hours and signs out every device. They must give it to the right person themselves.

**Plans, discounts, automatic payments and revenue:** `docs/billing.md`.

**Someone who sees only their own customers, and downloading everything:** `docs/access-and-export.md`.

**Not built:** reading a photo of a price list (needs a real AI model), email checks and self-service password reset (need email sending).
