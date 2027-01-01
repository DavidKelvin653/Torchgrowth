# Workflows

Written or changed from plain words: `docs/plain-words.md`.

Work that Torch does step by step, by itself (`/workflows`, under Agents). Spec: section 5 of `docs/workforce-builder-spec.md`.

## Where things are
| Part | File |
|---|---|
| Steps, limits, references and all checks that need no database | `src/workflows/definition.ts` |
| Carrying out a run, approvals, questions, pause and cancel | `src/workflows/run.ts` |
| Saving, versions, what starts a run, reading | `src/workflows/service.ts` |
| Events, read from the records themselves | `src/workflows/events.ts` |
| Ready-made workflows | `src/workflows/starters.ts` |
| Tables | `migrations/044_workflows.sql` |
| Tests | `tests/integration/workflows.test.ts`, E2E T48 |

## Rules
1. A workflow is data. Steps: tool, agent, ask, if, each (at most 50), parallel (2 to 4 branches), wait, listen, stop. At most 40 steps, four levels deep.
2. Every tool step goes through the Guardian as the workflow's agent. Approval, limits and the log work as everywhere else. A workflow never gains a right its agent lacks.
3. An agent step gets only tools that read. What it writes is used by later steps; anything that acts is a step of its own.
4. Every finished step is stored. A pass walks the steps from the start and uses the stored results, so a restart goes on where it stopped. A lease lets only one worker carry out a run at a time.
5. Only reading and agent steps are tried again. A change that was cut off is marked **unclear** and a person says whether it happened. It is never repeated by itself.
6. An approval runs its action once, in `decideApproval`. The run only reads the result. No, silence or a failed action ends the step as failed.
7. The same event, time or call starts a workflow once (`trigger_key`). Practice messages and test orders never start one. Only what happens after switching on counts.
8. A changed workflow is off until it was tried out and switched on again. Runs that started keep their version.
9. A try-out really looks things up. It asks no agent, sends nothing, changes nothing and waits for nothing.
10. Emergency stop: no run moves on and none starts. Runs go on after it is lifted. Runs that wait for AI (no provider, budget used) are paused with the reason.
11. The web address of a webhook is a secret. Only its hash is stored. `Idempotency-Key` makes a repeated call count once.
12. Agents can start only a workflow that is on. A workflow cannot start a workflow.

Limits per workflow: runs a day (50), steps in a run (100), AI tokens in a run (50,000; checked before each agent step, so the last one can go over). Records of finished runs are kept for 90 days. Deleting a customer deletes the runs that customer started.

13. What starts it: you, days of the week, a date (once, every year, every month; a shorter month uses its last day), every few hours, an event, or a web address. A single day that is over cannot be switched on. Torch does not know the days of Easter or Eid: the owner names them.

## Birthdays
Migration `062_birthdays.sql`, tests `tests/integration/birthdays.test.ts` and `tests/unit/month-day.test.ts`, E2E T68. A customer's birthday is a day and a month; the year is never asked or kept. A list fills in a missing one and never changes one; 3/5 is left out when the list does not show whether day or month comes first.

The ready-made workflow **Birthday greetings** looks every morning with the rule `birthdayOn: "today"`. `before` on `mail_send_group` and `wa_send_group` (`src/agents/tools.ts`) runs just before the owner is asked: nobody fits, so nobody is asked; otherwise the request names the day, so a yes on the next day still greets the same people. Such a request ends after 36 hours. Each greeting needs the owner's yes.

**The switch "Send without asking me"** (owner's decision of 1 January 2027; off at first, owner only). `src/domain/birthday-switch.ts`, migration 063, tests in `tests/integration/birthdays.test.ts`. It is a standing yes for one workflow and the exact words on the screen. The Guardian asks `standingYes` only at the point where it would ask the owner, so every other check has already passed. The owner is asked as before when:
- the words, the agent or the workflow are others, or the rules pick people in any other way than `birthdayOn: "today"`; changing the workflow switches it off,
- it is before 9:00 or after 19:00, or more than 100 people have a birthday (many lists hold 1 January for an unknown day),
- a greeting already went out today, or one still waits for a yes. The day is taken before sending, so a cut-off is never repeated,
- the person who switched it on is no longer the owner, or the workflow is off.

Email only. Do not widen it.

## If something fails
"If it fails" holds steps that run after a failure, for example a question to the owner. They do not undo anything by themselves: an undo is a normal step with its own approval.

## Not there yet
- Steps from outside agents (Agent Connect) and time limits per step beyond those of the tools.
- Missions: custom agents as task owners, evidence, blockers, a deadline per task.
