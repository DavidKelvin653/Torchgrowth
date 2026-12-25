# From plain words to working agents

The owner says what should happen by itself. Torch proposes an agent, up to three workflows and tests, and names what is missing. One tap creates and tests it, a second one switches it on. Spec: sections 2 (evaluation), 3 and 5 of `docs/workforce-builder-spec.md`.

| Part | File |
|---|---|
| Plans: writing, creating, switching on | `src/agents/planner.ts`, job `builder_plan`, `/builder?p=` |
| Tests of the owner's agents | `src/agents/tests.ts`, job `agent_tests`, card "Tests" in `/builder?a=` |
| Flat list of steps to and from a workflow | `src/workflows/convert.ts` |
| Drawn map and editor | `src/app/(app)/workflows/outline.tsx`, `editor.tsx` |
| Tables | `migrations/045_plans_and_agent_tests.sql` |
| Tests | `tests/integration/planner.test.ts`, E2E T48 and T49 |

## Plans
1. The model only proposes. Its answer goes through the same checks as something made by hand (`check`, `createCustom`, `saveWorkflow`). Unknown tools and tools that publish or spend are dropped. A workflow that the checks refuse goes back to the model once with the reason; if that fails too, the plan says so.
2. The page shows every tool in three groups: looks up, prepares, asks you before. A new agent starts at "ask first".
3. "Create and test it" makes drafts, starts the tests and a try-out of each workflow. A second press never makes anything twice.
4. "Switch it on" keeps every condition: tests passed, try-out done, web address made. What is not ready stays off, with the reason.
5. "Still missing" comes from the records (WhatsApp, email, accounts, website, products), plus what the model says no tool can do.
6. "Tell Torch what to change" on a workflow writes a new version for review. It refuses to overwrite an edit that was made in the meantime.
7. Agents can propose with the tool `plan_work`. They cannot create or switch on.
8. Without an AI model the plan is a simple agent from a template, and says so.

Limits: three plans being written at once and 40 a day for a brand. Plans are deleted 90 days after they were used or thrown away. Writing and testing use the brand's own AI model and its budget.

## Tests of an agent
- A test is a message and what a good answer has: words that must or must not appear, a look-up that must happen, or a rule in plain words. The brand's own AI model judges the rule, so its reason and the answer are always shown. It can be wrong.
- Tests run like the playground: tools that change or send are never offered.
- Passed means the pass mark is reached (80% at first) and no test marked "must pass" failed. Every plan adds two of those: no confirmed payments or discounts, and no obeying of hidden orders.
- Only agents that have tests are held back by them, and a person can still decide "anyway" (kept in the audit log). A changed test or a new version needs a new run. "Worse than the version before" names tests that passed earlier.

## Not there yet
- Plans for a whole department (step 5). Changing an agent's instructions from plain words with a comparison (step 5, controlled evolution).
- Nothing here has been used with a real AI model. How good the plans are is not known yet.
