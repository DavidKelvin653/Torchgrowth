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
| 2 | Objectives and success measures | planned | Only role and instructions |
| 2 | Autonomy per agent | planned | Levels exist per brand |
| 2 | Limits per agent | sandbox-tested | Tokens a day and cost a month; missing: tool quota, forecast |
| 2 | Triggers: by hand, schedule, event, webhook | planned | Recurring missions exist for built-in agents only |
| 2 | Evaluation: tests, thresholds, regression check | planned | |
| 2 | Templates | planned | |
| 3 | Create from plain words, reviewed before activation | sandbox-tested | One agent; missing: departments, missing-integration list, evaluation suite |
| 4 | Shared registry with schema, permission and side-effect class | implemented | Missing: per-tool cost, timeout and retry policy |
| 4 | Custom tools: REST, webhook | planned | |
| 4 | Outside agents over REST and MCP | sandbox-tested | `docs/agent-connect.md` |
| 4 | Sandboxed scripts | planned | See decision 4 |
| 5 | Workflows: steps, conditions, bounded loops, parallel, waits, approval, retry, handoff | planned | |
| 5 | Visual editor, dry run, traces, versions | planned | |
| 6 | Missions that survive a restart, with plan, limits, pause and cancel | sandbox-tested | Missing: custom agents as task owners, evidence, blockers, deadlines per task |
| 7 | Team, debate, consultation with depth and token limits | sandbox-tested | |
| 7 | Departments with shared goal, budget, queue and report | planned | |
| 8 | Proposed improvements compared with a baseline, reviewed, reversible | planned | Versions and rollback exist |
| 9 | Partnership Agent, profile, pipeline | planned | Affiliate agent and CRM exist |
| 9 | Infarate contract | planned | No Infarate API or credentials seen |
| 10 | Builder sections, department and partnership pages, phone and desktop | partly | `/builder` exists |
| 11 | Templates to share, without private data | partly | Export exists but includes knowledge text |
| 12 | Tenant isolation, roles, encrypted secrets, audit, approval bound to the exact action | implemented | Guardian hashes the exact input |
| 13 | Cost per brand, agent and mission, hard caps | implemented | Missing: per tool, concurrency limit |
| 15 | Backup and restore proven | partly | Production backup not verified |

## Order of work
Spec section 14, in its order. Each step is tested, committed and pushed before the next.
