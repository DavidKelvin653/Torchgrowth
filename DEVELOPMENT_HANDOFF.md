# Development handoff (MVP 3: Torch Arena & Agent Engine)

Read this first in a fresh session, then `CLAUDE.md` and `BUILD_STATUS.md`. Spec for this stage: the owner's "TORCH GROWTH MVP 3" brief (phases A–G below).

## Status by phase
| Phase | State |
|---|---|
| A. Shared AI engine + agent registry | **Done** (this file's "Architecture"). Tested with the AI SDK's mock models only; no real AI provider has been called. |
| B. Torch Arena homepage + persistent conversations | **Done**: `/` is the Arena; old dashboard at `/dashboard`. Direct chat + automatic routing, streaming, history, image attachments, inline approval cards, agent activity roster. Team/Debate/Mission modes are Phase D (not shown in the UI until they work). |
| C. Connect the seven agents to all operational tools | **Done**: 25 tools. `src/agents/tools-ops.ts` adds products/accounts/media/posts/campaigns listings, graphic + template-video rendering, fact-checked draft generation, agent-written drafts (same validation as the UI via `src/domain/post-input.ts`), scheduling of owner-approved posts (sensitive), tracked links, Google Ads read-only sync, audience/competitor insights, campaign pause (Guardian/protective). Agent actions are audited as `agent:<name>`. |
| D. Collaboration (Team/Debate/Mission modes) + mission orchestration | **Done**: `src/agents/collab.ts` (Team: 2–4 specialists in parallel → Commander synthesis; Debate: proposals → critiques → verdict; contributions stored on the message), `src/agents/missions.ts` (Commander plan via structured output, validated DAG, ≤3 parallel ready tasks, dependency results shared, retries, skip on failed inputs, per-run token/task limits, review vs success metrics, crash recovery, pause/resume/cancel/run-now), worker jobs `mission_plan`, `mission_step`, cron `mission_dispatch`. UI: Arena mode switcher (Chat/Team/Debate/Mission), `/missions`. |
| E. Memory + context optimisation (Postgres, optional pgvector) | **Done**: `agent_memories` (migration 009, full-text + importance + recency ranking, hash de-dup), `src/agents/memory.ts`, `src/agents/context.ts` (context = workspace facts + conversation summary + ≤6 relevant memories, capped at 6,000 chars; compression of conversations past 16 unsummarised messages into summary + owner facts on the worker; nightly measured-performance learning). Tools `recall_memory`, `remember_fact`. UI `/memory`. pgvector not used (not available locally). |
| F. Autonomous execution, approvals UI, security | **Done**: recurring missions (every N hours until an end date, `mission_dispatch` cron), Approval Centre `/approvals` (pending actions + agent drafts + decision history), execution monitoring (mission page: tasks per run, events, tokens/cost; Arena badges), pause/resume/cancel/run-now, operating limits (tasks/run, tokens/run, end date, ≤10 active missions), failure recovery (task retry, stale-task recovery, lost-job recovery, planning back-off, auto-pause on missing AI/budget), emergency stop halts missions deterministically. |
| G. Testing + interface refinement | **Done** for this stage: 233 unit/integration + 14 browser tests (incl. a mission executed by the real worker against a simulated OpenAI-compatible server), overflow checks at 320/390/768/1440 px for all new pages, Arena duplicate-reply flash fixed. |

## Architecture (Phase A)
- **Engine** `src/ai/engine.ts`: `engineGenerate` / `engineStream` on Vercel AI SDK v7 (`ai`, Apache-2.0). Per call: reserve budget under `pg_advisory_xact_lock` → call the owner's preferred provider → on failure try only providers with `fallback_allowed` → write `ai_usage` (tokens, owner-priced cost, status). Tiers: `light` / `strong` model per provider.
- **Providers** `src/ai/providers.ts`: OpenAI, Anthropic, Google Gemini (`@ai-sdk/*`), DeepSeek, Qwen, Ollama and any OpenAI-compatible server (`@ai-sdk/openai-compatible`). Keys encrypted with the app's `encryptSecret` (AAD `ai_provider:{id}`), never returned by any API. Availability check uses each provider's model-list endpoint (no tokens, no cost). Test hooks: `setModelFactory`, `setProviderChecker`.
- **Config** `src/ai/config.ts`: provider CRUD, budgets (`ai_budgets`, defaults 100k tokens/day, 2M/month, optional USD limits, max output tokens), agent on/off + tier override (`agent_settings`).
- **Agents** `src/agents/registry.ts`: seven agent definitions (instructions, tier, tool allow-list, router keywords) + `SHARED_RULES` + `routeMessage` (deterministic keyword router, no model call; multi-domain → Commander).
- **Tools** `src/agents/tools.ts`: `AgentTool` = id, Zod input, permission (`read|draft|control|publish|spend`), `sensitive`, `run` returning `{ok,data,summary}` or `{ok:false,code,message}`. Real wrappers of existing domain functions only.
- **Guardian** `src/agents/guardian.ts` (deterministic, the only path to tools): agent enabled + tool allow-list → Zod validation → `spend` always refused → emergency stop / inactive workspace blocks control+publish → rate limits (60 calls/10 min/workspace, 8/response) → sensitive tools create a de-duplicated `agent_approvals` row instead of acting. `decideApproval` atomically claims and executes the exact approved input once, re-checking every rule. Every call logged in `agent_tool_calls`.
- **Runner** `src/agents/run.ts`: `runAgent` / `streamAgent` build AI SDK tools whose `execute` calls the Guardian; tool output reaches the model size-limited and labelled `data_untrusted`.
- **UI/API**: `/ai` (AI Engine page), `/api/ai/providers[/id[/check]]`, `/api/ai/budget`, `/api/agents/[agent]`, `/api/agents/approvals[/id]`.
- **DB**: `migrations/006_ai_engine.sql`.

## Decisions
- **Vercel AI SDK** for providers, tools, streaming and structured output. One shared engine; agents are configuration.
- **No LangGraph (for now)**: durable, resumable orchestration already exists in Graphile Worker + Postgres; mission steps (Phase D) will be worker jobs with explicit state in tables. Revisit only if graph-style branching becomes complex.
- **No pgvector yet**: not installed in the local Postgres; Phase E starts with Postgres full-text search + recency, with pgvector as an optional extension if the owner's database has it.
- **Postiz** (AGPL-3.0): not used; **Ollama**: supported as a provider (no code copied); **FFmpeg**: already used as an external program.
- Torch never ships or pays for an AI key. A paid provider is used only if it is the owner's preferred provider or the owner allowed fallback to it.

## Phase B architecture
- **DB** `migrations/007_arena.sql`: `conversations` (mode auto|direct|team|debate|mission, agent, summary fields reserved for Phase E) and `messages` (ordered by `seq`; status streaming|complete|error; tool events, route, usage).
- **Domain** `src/agents/conversations.ts`: `prepareTurn` stores the user message, picks the agent (explicit choice > direct-mode agent > `routeMessage`), opens a `streaming` assistant message and builds model input (last 12 complete messages, assistant turns attributed to their agent, workspace context, images ≤4 MB as image parts, other attachments as references). `completeTurn` / `failTurn` record the outcome. Turns left `streaming` for 10+ minutes are reported as interrupted. One turn at a time per conversation.
- **API** `/api/arena/conversations` (GET/POST), `/api/arena/conversations/[id]` (GET/PATCH title/DELETE archives), `/api/arena/conversations/[id]/messages` (POST → plain-text stream; `x-agent`, `x-message-id`, `x-route-reason` headers; `consumeStream()` so a reply finishes and is saved even if the phone disconnects).
- **UI** `src/app/(app)/page.tsx` + `src/app/(app)/_arena/` (`arena.tsx`, safe `markdown.tsx`).

## MVP 4 (owner brief "TORCH GROWTH MVP 4 — AUTONOMOUS MARKETING ECOSYSTEM", plus the @Mention Engine, Agent Connect and native specialist agents briefs)
| Phase | State |
|---|---|
| A. Facebook Pages + TikTok | **Done** (simulated APIs only). `src/providers/facebook/adapter.ts`, `src/providers/tiktok/adapter.ts`, OAuth providers in `src/providers/oauth.ts`, account choice after OAuth (`oauth_account_choices`, `completeAccountChoice`, `/connections/select`), Facebook Studio `/facebook`, TikTok Studio `/tiktok` (TikTok's required posting UX), manual publishing (`recordManualPublication`, `/api/posts/[id]/manual-published`), migration 010. Docs: `docs/facebook-tiktok-setup.md`. Agents use them through the generic draft/schedule tools; metrics flow through `collectMetrics`. |
| B. Intelligence Gateway | **Done** (simulated models). `src/ai/gateway.ts`: catalogue (workspace providers + `ai_models` with tier light/standard/strong, tools/vision/structured flags, per-model prices; implicit light/strong models when none are listed) and deterministic routing: manual choice (Arena) > agent preference (`agent_settings.model_ref`) > cheapest authorised capable model (exact tier, then stronger, then weaker); authorised = preferred provider, fallback-allowed providers, opted-in built-in models; providers with a failed check in the last 2 h are skipped; after a provider-level failure its other models are skipped; no fallback after a completed step. `src/ai/builtin.ts`: installation-funded models from server env (`BUILTIN_AI_*`), OFF unless enabled AND an installation-wide monthly cap exists AND the workspace opts in; every model must be priced; keys never leave the server. `src/ai/compare.ts`: same prompt on 2–3 models (no fallback). Hourly `ai_provider_checks` job. UI: AI Engine (models, built-in status/opt-in, compare, agent model), Arena model selector. Migration 012. |
| C. Strict enforcement | **Done**. `src/ai/engine.ts`: per-STEP reservations from the exact messages of each model step (prompt upper bound: 2 ASCII chars/token, ≥1 token per non-ASCII char, fixed image allowance, tool definitions) + max output, tokens AND cost, under an installation-wide advisory lock, checked against every applicable scope (workspace budget + `ai_limits`: global, user, agent, mission, campaign, provider) including in-flight reservations; paid models without prices are refused (fail-closed); usage above a reservation suspends the provider (`suspended_at/_reason`), alerts and audits; no provider fallback after a completed step; stale reservations released by the `maintenance` job. Guardian: per-agent daily action limits (`agent_settings.daily_action_limit`), append-only `audit_events` (trigger). UI: AI Engine shows suspensions, extra limits, actions/day. Migration 011. |
| D–J (multi-brand, Commercial Studio, organic growth, pre-launch, campaign intelligence, controlled autonomous publishing, release) | Not started |
| @Mention Engine, Agent Connect (Phase K), native specialist agents + Agent Builder | Not started |

Fixed during Phase B: conversation compression used timestamps as its boundary (user+assistant messages share one), now the message sequence.
Fixed during Phase A: reconciliation accepted only linkedin.com links and said "LinkedIn" for every platform (now per-platform hosts, `src/providers/permalinks.ts`); TikTok int64 IDs lost precision in `JSON.parse` (now parsed losslessly).

## Known limits / next ideas
- Nothing has been run against a real AI provider or real social accounts from this environment; all agent tests use simulated models.
- Budgets: fixed in MVP 4 Phase C (per-step upper-bound reservations; overruns suspend the provider).
- Team/Debate stream only Commander's final answer; specialist contributions appear when the stream ends.
- Memory retrieval is lexical (Postgres full-text). pgvector embeddings could be added if the owner's database supports it and an embedding model is configured.
- Images in Arena are sent to the model only when attached; models without vision fail and say so.
- Missions cannot publish on their own: posts still need the owner's approval, and scheduling requests need approval too.

## How to verify
`pnpm lint && pnpm typecheck && pnpm test && PW_CHROMIUM_PATH=/opt/pw-browsers/chromium pnpm test:e2e && pnpm build`. Postgres: see CLAUDE.md (local cluster at /var/lib/torchpg/data; restart command in BUILD_STATUS if the container restarted).
