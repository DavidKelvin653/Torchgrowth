# Departments, better versions of agents, and cost controls

Spec: sections 7, 8 and 13 of `docs/workforce-builder-spec.md`.

| Part | File |
|---|---|
| Departments | `src/agents/departments.ts`, `/api/departments`, `/departments` |
| The work itself (plan, tasks, reports, recovery) | `src/agents/missions.ts` |
| Better versions | `src/agents/evolve.ts`, job `agent_improve`, card "Better version" in `/builder?a=` |
| Limits, warnings, waiting | `src/ai/engine.ts` (`reserve`) |
| Tables | `migrations/046_departments_and_improvements.sql` |
| Tests | `tests/integration/departments.test.ts`, E2E T50 |

## Departments
- A department is a goal, members, notes, a rhythm and a monthly AI limit. It owns one repeating mission; "Give it one task" adds single missions. It gives no agent a tool, a permission or more independence.
- No members chosen: the Commander picks from all built-in agents and the owner's active agents that work in teams.
- The limit covers all missions of the department (`ai_limits`, scope `department`; the values live only there). When it is used up, the work pauses and goes on by itself when the next day or month (UTC) begins. A pause by a person is never undone by itself.
- Planning sees what other departments did in the last 7 days, so that work is not done twice. This is a hint to the model, not a lock.
- Every run leaves a row in `mission_reports`. A task that ends with "BLOCKED: ..." shows up as "It needs you".
- At most 8 departments, and 10 active department missions next to the 10 other ones.

## Better versions
1. Started by a person, by the Commander's tool `agent_improve`, or by Torch itself: three bad answers or failures since the last look, at most once a week for each agent. Problems with the AI account do not count.
2. An agent without tests first gets the two safety tests. The version in use and the new one run the same tests.
3. Offered only when no test got worse, no test that must pass fails, and the share is not lower. Else the agent stays as it is and the page says which test was worse.
4. More tools and a stronger model are only named (`wants`) and are not ticked. The tests run again when a person grants one. Independence and budget are never part of a version.
5. Taking it over makes a normal new version, so going back works as always. A newer edit is never overwritten.

The same model writes, answers and judges, and a few tests cannot prove that a version is better. The page shows both results and every changed sentence.

## Cost controls
- Hard caps are checked before every model step, as before. New: one warning at 80% and one when nothing is left, for each limit and period.
- At most 8 model calls of one brand at a time. Others wait up to a minute, then stop with `AI_BUSY`.
- `/ai` shows use by department, mission and tool. Tools have a count, not a price: a model step cannot be split over the tools it used.

## Not there yet
- A department from one sentence through "Say what you want" (the form needs a name and a goal).
- Improvements of workflows from measured results; "Tell Torch what to change" exists. A deadline for each task. Cached answers and batched requests.
