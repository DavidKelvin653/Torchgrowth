# Ready-made agents (marketplace foundation)

Page `/templates`, code `src/market/`, tables in migration 048. Specification: section 11 of `docs/workforce-builder-spec.md`.

## How it works
- **Share.** From an agent, or from a workflow of a built-in agent. Torch makes a copy, takes private data out, and shows the whole copy and everything it took out. The person confirms exactly that copy (its fingerprint). If the agent changes in between, they have to look again.
- **Review.** The owner of this installation reads every version before others see it, on `/templates?v=review`. Accepting is bound to the same fingerprint. What the installation owner shares is live at once, because they have just read it.
- **Add.** The page shows what it may do: looks up, prepares, asks before each. That list comes from this Torch's own tools, never from the author. "Allow this and add it" puts it through the Agent Builder like any plan: draft, off, tested, with "Asks before it changes anything" at most. What was agreed is stored in `template_installs.agreed`.
- **New version.** Nothing changes by itself. The owner sees old and new text side by side and ticks each new tool. Their own tools, limits, model and independence stay. The agent is off until it is switched on again, and version history leads back.
- **Report and block.** Any business can report one. The installation owner can block it, and with a second tick switch off every copy.
- **File.** The same package can be downloaded and added to another Torch.

## What a package holds (`torch-template/1`)
Agent (name, role, instructions, goals, tools, limits), up to five workflows, tests, and a sentence about each outside service. Never knowledge, memory, Business DNA, customers, results, keys, addresses of services, model choice, costs or ids.

Removed on the way out (`package.ts`): keys, email addresses, web addresses, phone numbers, the business name, names of customers and partners, any sentence that repeats eight words in a row from the knowledge, memory or Business DNA. Workflows that point at the author's own records or other agents are left out. Hidden characters are removed when sharing and refused when adding. A newer format is refused.

## Limits to know
- The check is a set of rules. A private fact in other words, or a price, can remain. That is why a person confirms the text and the installation owner reads it. Prices, promises, passwords and "do not tell the owner" are pointed out.
- **Nothing is sold.** Every template is free. The column `access` exists for later; a premium one cannot be added. Commission, payouts and paid plans for templates are not built and need the owner's decision.
- Templates are shared inside one installation. Between installations there is only the file.
- Departments cannot be shared yet.
- Agents can find a ready-made agent (`template_search`) and suggest it. Only a person adds it.

Tests: `tests/integration/marketplace.test.ts`, browser test T52.
