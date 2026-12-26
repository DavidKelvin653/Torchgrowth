# AI Workforce Builder: what exists, what is decided, what is left

Owner's specification: `docs/workforce-builder-spec.md` (25 Dec 2026). This page is its requirement matrix (section 16). Keep it true.

Status words: **planned**, **partly** (some of it works, the rest is named), **implemented** (automated tests pass), **sandbox-tested** (used end to end against simulated models or services), **externally authorised**, **production-activated**. Nothing here is externally authorised or production-activated.

## Decisions
1. The existing Agent Builder, Guardian, missions, Agent Connect and Intelligence Gateway are extended. No second engine, registry or approval system.
2. The Guardian stays the only door to a tool, also for workflows, custom tools and delegated work. A workflow step is a normal tool call, so approval, limits, the emergency stop and the log apply without new code.
3. Workflows are data (a checked list of typed steps) run by the existing worker with state in Postgres. No new workflow service.
4. Custom tools call only addresses the owner entered, through the existing guarded fetch. Scripts written by users are not run on our servers until there is real isolation; that needs paid or separate infrastructure and the owner's approval.
5. Rules that never change (`docs/full-fit-spec.md`) win over this specification: no agent confirms a payment, changes a price, gives a discount or refunds. "Negotiation" prepares text for a person.
6. Arena stays the home page and no main menu item is added.

## Matrix
| Spec | Requirement | Status | What exists or is missing |
|---|---|---|---|
| 2 | Identity, tools, versions, cloning, rollback, draft and active, playground | sandbox-tested | `src/agents/custom.ts` |
| 2 | Model choice, strength, routing | sandbox-tested | Missing: reasoning effort, per-task preference |
| 2 | Knowledge and Business DNA with source | partly | Text files only |
| 2 | Memory per agent, with retention and deletion | planned | Memory exists per brand, not per custom agent |
| 2 | Objectives and success measures | implemented | Written by the owner and given to the agent; not measured automatically yet |
| 2 | Autonomy per agent | implemented | Read, drafts, ask first, or the brand's level. It only narrows the brand's level |
| 2 | Limits per agent | sandbox-tested | Tokens a day, cost a month, tool uses a day; missing: forecast |
| 2 | Triggers: by hand, schedule, event, webhook | sandbox-tested | Through a workflow, for built-in and own agents (`docs/workflows.md`) |
| 2 | Evaluation: tests, thresholds, regression check | sandbox-tested | `docs/plain-words.md`. Rules are judged by the brand's own model |
| 2 | Templates | sandbox-tested | Ten industry starters (`src/agents/packs.ts`); departments come with section 7 |
| 3 | Create from plain words, reviewed before activation | sandbox-tested | One agent, up to three workflows, tests and what is missing (`docs/plain-words.md`). Missing: departments, model policy, knowledge needs |
| 4 | Shared registry with schema, permission and side-effect class | implemented | Own tools also have cost, timeout and retry rules; built-in ones do not |
| 4 | Custom tools: REST, webhook | sandbox-tested | `src/agents/custom-tools.ts`, `/builder?v=tools`. Only a fake local service has been called |
| 4 | Outside agents over REST and MCP | sandbox-tested | `docs/agent-connect.md` |
| 4 | Sandboxed scripts | planned | See decision 4 |
| 5 | Workflows: steps, conditions, bounded loops, parallel, waits, approval, retry, error steps, handoff | sandbox-tested | `docs/workflows.md`. Undo is a step the owner adds, not automatic |
| 5 | Visual editor, dry run, traces, versions | sandbox-tested | Drawn map that is also the editor, try-out, record of every step, versions, drafts and changes from plain words. Steps move with buttons, not by dragging |
| 6 | Missions that survive a restart, with plan, limits, pause and cancel; follow-ups by event | sandbox-tested | Events continue workflows, not missions. Missing in missions: custom agents as task owners, evidence, blockers, deadlines per task |
| 7 | Team, debate, consultation with depth and token limits | sandbox-tested | |
| 7 | Departments with shared goal, budget, queue and report | sandbox-tested | `docs/departments.md` |
| 8 | Proposed improvements compared with a baseline, reviewed, reversible | sandbox-tested | Agents only (`docs/departments.md`). Missing: workflows from measured results |
| 9 | Partnership Agent, profile, pipeline | sandbox-tested | `docs/partnerships.md`, `tests/integration/partners.test.ts`, T51. No web search, no live email, no real partner |
| 9 | Infarate contract | sandbox-tested | `docs/infarate-contract.md`: proposed, simulated Infarate only, not confirmed by Infarate |
| 10 | Builder sections, department and partnership pages, phone and desktop | implemented | `/builder`, `/departments`, `/partners`; not tried on a real phone |
| 11 | Templates to share, without private data | partly | Export exists but includes knowledge text |
| 12 | Tenant isolation, roles, encrypted secrets, audit, approval bound to the exact action | implemented | Guardian hashes the exact input |
| 13 | Cost per brand, agent, department and mission, hard caps, warnings, calls at once | sandbox-tested | Missing: cached answers, batched requests. Own tools: cost, daily and monthly limits, three calls at once |
| 15 | Backup and restore proven | partly | Production backup not verified |

## Own tools
One HTTPS call to a fixed address, with typed inputs and an optional typed answer. Agents reach it only through the Guardian.
- A tool that changes something always needs approval of the exact input. No autonomy level lifts this, and PUT, PATCH and DELETE always count as a change.
- A change is never repeated by itself. No answer, or a server error, is reported as "may or may not have happened".
- Editing a tool switches it off and cancels waiting approvals. A look-up must be tested before it is switched on. Testing a change only shows the request.
- The key is encrypted, never shown again, sent only in its header, and asked for again when the address moves to another server. Private addresses and redirects are refused.
- Only the owner's own agents can use them for now, not the built-in ones.

## Order of work
Spec section 14, in its order. Steps 1 and 2 are done except memory per agent, reasoning effort and outside tools for built-in agents. Step 3 is done except the mission gaps named in the matrix. Steps 4 and 5 are done; what they leave open is in `docs/plain-words.md` and `docs/departments.md`. Each step is tested, committed and pushed before the next.
