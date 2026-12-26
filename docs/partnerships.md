# Partnerships

Page `/partners`, code `src/partners/`, tools `src/agents/tools-partners.ts`, tables in migration 047. Specification: section 9 of `docs/workforce-builder-spec.md`.

## What it does
- **Profile** (`partner_facts`): facts about the business with source. An agent suggests, a person confirms. Each fact is open, ask or never. Only confirmed facts that are not "never" can go into a message.
- **Pipeline** (`partners`): found, proposed (written, nothing sent), submitted, approved, operational, rejected, ended. The database refuses the last five without a basis and a name. "submitted" comes from an email that a live provider took, or from a person. Approved, operational, rejected and ended come from a person; an agent can only suggest them.
- **Evidence** (`partner_evidence`): Torch reads the partner's own public pages (`site.ts`). robots.txt is obeyed, there is no sign-in, no CAPTCHA is passed, private addresses are refused, and an agent can open only usual paths and links it saw, so an address cannot carry data out.
- **Terms** (`partner_terms`, questions in `terms.ts`): an agent's answer needs words that are found in the page or agreement. A person's answer is never replaced by an agent.
- **Messages** (`partner_messages`): `wording.ts` marks figures and claims that no confirmed fact holds, and words that sound like signing. A marked message cannot be sent until it is changed or a person says it is true.
- **Sending**: approval holds for one message version, recipient, subject, body and list of facts, and is never automatic (`partner_send` is not in `GRANTABLE`). `mayStillSendPartner` checks again in the moment of sending. At most 20 a day, one first message in 14 days, two reminders. Unclear messages are never repeated.
- **By itself** (`partner_tick`, hourly): writes a reminder after a week without an answer (no AI), tells about renewals 30 days before, asks Infarate about offers.
- **Agent**: `agent.ts` puts a ready plan in the Agent Builder. Agent, weekly workflow and tests are made by `createPlanned` like any other plan. When it is on, one sentence starts a Partnerships department.

## Limits to know
- There is no web search. The agent names companies its AI model knows, and Torch then checks that their website is real. A search service needs a provider and perhaps a budget.
- Answers are seen when they come into the Torch inbox. Live incoming email is not built, so an answer in the owner's own mailbox is pasted under "They answered".
- Agreements and documents are text and links. File upload for them is not built.
- The wording check is a set of rules. It can miss a false claim in unusual words, so the owner still reads every message.
- Agents do not sign, accept, pay or fill in other websites' forms.
- Infarate: see `docs/infarate-contract.md`. Tested only against a simulated one.

Tests: `tests/integration/partners.test.ts`, browser test T51 (email in practice mode).
