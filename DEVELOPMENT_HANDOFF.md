# Development handoff (MVP 3: Torch Arena & Agent Engine)

Read this first in a fresh session, then `CLAUDE.md` and `BUILD_STATUS.md`. Spec for this stage: the owner's "TORCH GROWTH MVP 3" brief (phases A–G below).

## Status by phase
| Phase | State |
|---|---|
| A. Shared AI engine + agent registry | **Done** (this file's "Architecture"). Tested with the AI SDK's mock models only; no real AI provider has been called. |
| B. Torch Arena homepage + persistent conversations | Not started |
| C. Connect the seven agents to all operational tools | Partly: 9 read/control tools exist (`src/agents/tools.ts`). Content, media, publishing, scheduling, campaigns and Google Ads tools still to add. |
| D. Collaboration (Team/Debate/Mission modes) + mission orchestration | Not started |
| E. Memory + context optimisation (Postgres, optional pgvector) | Not started |
| F. Autonomous execution, approvals UI, security | Partly: Guardian + approvals backend done; approval UI and autonomous runs not started |
| G. Testing + interface refinement | Ongoing |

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

## Next steps (Phase B)
1. Migration 007: `conversations` (workspace, title, mode, agent, summary, archived) and `messages` (role, agent, content, parts jsonb, attachments, tool events, usage, status).
2. Make `/` the Torch Arena (move the current dashboard to `/dashboard`, keep it in the nav), with a conversation list, composer with attachments (existing asset upload), automatic agent selection (`routeMessage`) plus a manual agent picker, streaming via `streamAgent` → `toUIMessageStreamResponse`, inline approval cards, and an agent activity strip.
3. E2E: Arena with no provider configured must say so plainly; with the mock model factory (test-only env), stream a reply.

## How to verify
`pnpm lint && pnpm typecheck && pnpm test && PW_CHROMIUM_PATH=/opt/pw-browsers/chromium pnpm test:e2e && pnpm build`. Postgres: see CLAUDE.md (local cluster at /var/lib/torchpg/data; restart command in BUILD_STATUS if the container restarted).
