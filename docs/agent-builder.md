# Torch Agent Builder

Owner-made agents that work alongside the built-in team. Page: `/builder`. Code: `src/agents/custom.ts`, `src/agents/custom-catalogue.ts`, API `POST /api/builder` (`op` dispatcher).

**Status:** built and tested with simulated models only (AI SDK mocks and a fake model server in E2E). No real AI provider has been called. Running a custom agent uses the brand's own AI Engine and counts against its budgets; built-in paid models stay disabled unless the owner enables them with limits.

## Creating an agent
1. Describe it in plain language. If the brand's AI Engine is configured and within budget, it drafts the configuration (structured output; tools outside the catalogue are removed). Otherwise a deterministic template drafts it, and the page says so.
2. Review and edit: name, icon, colour, @handle, role, personality (tone + traits), instructions, tools, model (or automatic routing) and strength, routing words, daily token and monthly cost limits, collaboration switches, knowledge base use.
3. Save. It is created as a **draft** (version 1).
4. Test it in the playground, then **Activate**.

## Safety (enforced in code, not by instructions)
- **Tool catalogue.** Read tools, draft tools, and approval-gated actions. Custom agents never get publishing, spending, autonomy or agent/bot-management tools. The Guardian intersects the stored tool list with the catalogue at every call, so a tampered configuration grants nothing.
- **Same rules as the built-in agents.**
  - Sensitive tools create approval requests.
  - The daily action limit applies.
  - The emergency stop applies.
  - The brand budget applies, plus the agent's own limit (`ai_limits`, scope `agent`, key `custom:<id>`).
- **Brand scope.** Agents are scoped to one brand: another brand cannot resolve or run them.
- **Status.** Drafts run only in the playground. Archived agents never run.
- **Overlap check.** An agent whose tools all belong to one built-in agent, with mostly the same routing words and short instructions, is a duplicate. It can be saved but not activated: mention the built-in agent instead.

- **What it may do.** Each agent can be limited to reading, drafts or asking first. This only narrows the brand's autonomy level.
- **Own tools.** The owner can add HTTPS tools: see `docs/workforce-builder.md`.

## Versions
- Every saved configuration is a new immutable version.
- Rollback copies an earlier version into a new one, so history is never rewritten.
- The playground can test any version before it is made current.

## Knowledge base
- Text documents (pasted, or loaded from `.txt`/`.md` files), up to 50 per agent.
- Chunked and indexed with Postgres full-text search.
- The most relevant excerpts are passed to the model as data, never as instructions. No embeddings and no external services are used.

## Collaboration
- **Arena:** @mention by name (`custom:<id>`). Mentioned alone, the agent answers directly; mentioned with others, it joins a Team.
- **Team and Debate:** it contributes findings and proposals; built-in agents critique.
- **Consultation:** built-in agents can consult it with `consult_agent { custom: "<handle>" }`, and it can consult others (one level deep, at most 2 per answer).
- **Auto-routing:** optional and keyword-based. The Arena may route a matching request to it.

## Import / export
- Export produces `torch-agent-export/1` JSON: configuration plus knowledge text.
- Import always creates a draft.
- Tools unknown to this installation are dropped and reported.
- The model choice is cleared, because models belong to a brand's AI Engine.

## Not included
- A2A protocol (still outstanding).
- Marketplace or sharing between accounts.
- Any paid feature.
