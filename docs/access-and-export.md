# Private customer chats and the full download

## The "Own customers" role
A person with the role `staff` sees only chats that a manager gave to them (Messages, "Assigned to"), with that customer's orders and sent invoices, on one page: `/mine`.

- **The server decides, not the screen.** `requireWorkspace` and `pageContext` refuse this role unless the caller says it is safe for it. A new page or route is therefore closed to them until someone opens it on purpose.
- Every read and change in `src/domain/mine.ts` starts from who the chat belongs to at that moment. Taking a chat away works at once, also for its pictures and voice notes. A chat of somebody else and one that does not exist give the same answer.
- `tests/integration/private-chats.test.ts` lists the only five files that open the door and every file that reads team membership directly. Adding one makes the test fail until it is reviewed.
- Other roles see all chats, as before.

## Download everything
Settings and Plan, for the owner of a business: one zip with spreadsheets (`tables/`), exact data (`for-computers/`), uploaded files and files customers sent. It works whatever the state of the plan, and never counts as new work.

- Tables come from the database itself, so a new table is included without anyone remembering it. A test fails when a table with a `workspace_id` is left out without a reason.
- Passwords, keys, saved cards and secret links are left out by name (`isSecret`), and a test fails when a new column sounds like a secret.
- Everything is read at one moment, piece by piece, so a large business does not fill the server's memory, and at most two downloads run at a time. Limit: 4 GB. Six downloads an hour, and each is in the activity log.
