# What an agent remembers

Every agent that a business builds has its own memory, next to the Business Memory that all agents share (`src/agents/memory.ts`). Code `src/agents/own-memory.ts`, tool `src/agents/tools-memory.ts`, tables in migration 049, screen "What it remembers" on the agent's page.

## How it fills, without work or AI cost
| What | Where it comes from |
|---|---|
| Your opinion of an answer | "Good answer" and "Bad answer" with your reason. The newest opinion counts |
| Your decisions | Yes and no on its requests. An earlier yes approves nothing new |
| Its own lessons | The tool `agent_note`, at most 20 a day |
| Its earlier work | The run history. Similar questions and answers are found again; try-outs and answers you did not like are left out |
| What you tell it | "Tell it something", or "Always keep" on something it learned. At most 15, in mind for every task, no end date |

At each task it gets what you told it, up to six learned things and up to two similar answers, at most 5,000 characters. This makes each AI request a little longer. Workflows, missions, departments, the Arena and questions from other agents all use it.

## Limits that hold
- Memory is text. It gives no tool, permission or approval; the Guardian checks every action as before.
- `agent_note` comes with the memory and cannot be chosen. An agent that may only look things up, one asked by such an agent, a try-out and a workflow step cannot write. It does not count as one of the daily actions, so memory never costs an agent its work.
- Email addresses, phone numbers and keys are masked or refused. Lessons about getting around rules, not telling the owner, or passwords are refused. These checks are rules and can miss unusual wording, so learned things are marked for the model as data.
- Every agent and every brand has its own. Files, shared templates and copies of an agent never contain it.

## Forgetting
- Learned things and the run history go after 365 days, or 90 or 30 if chosen (nightly, `forgetOld`). **Before this, the run history was kept without end.** What the owner told it stays until removed.
- One thing, one answer with what came from it, or everything can be deleted by a manager. Deleted is deleted; the audit log says that it happened, not what it was. Backups keep it until they expire.
- When a customer is erased, notes and answers with their address, number or name go too, and so do entries in Business Memory with their address, number or full name. A shorter form of the name can remain. Conversations in the Arena are not searched.
- "Off" uses nothing and learns nothing. What was there stays until deleted.

Tests: `tests/integration/own-memory.test.ts`, browser test T53. Simulated AI only.
