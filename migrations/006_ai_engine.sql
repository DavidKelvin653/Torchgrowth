-- MVP 3 Phase A: shared AI intelligence engine (owner-funded providers), budgets, usage ledger,
-- agent tool-call log, approvals and per-agent settings.

CREATE TABLE ai_providers (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id        uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  kind                text NOT NULL CHECK (kind IN ('openai','anthropic','google','deepseek','qwen','ollama','openai_compatible')),
  label               text NOT NULL CHECK (length(label) BETWEEN 1 AND 60),
  base_url            text,
  api_key_ciphertext  text,
  key_version         int,
  light_model         text NOT NULL CHECK (length(light_model) BETWEEN 1 AND 120),
  strong_model        text NOT NULL CHECK (length(strong_model) BETWEEN 1 AND 120),
  -- Owner-declared: this provider bills per use. Paid providers are never used automatically unless
  -- they are the owner's preferred provider or the owner allowed fallback to them.
  is_paid             boolean NOT NULL,
  priority            int NOT NULL DEFAULT 100,
  fallback_allowed    boolean NOT NULL DEFAULT false,
  enabled             boolean NOT NULL DEFAULT true,
  -- Owner-entered prices (USD per million tokens) for cost estimates; NULL = estimate unavailable.
  price_in_per_mtok   numeric(12,4) CHECK (price_in_per_mtok >= 0),
  price_out_per_mtok  numeric(12,4) CHECK (price_out_per_mtok >= 0),
  last_check_at       timestamptz,
  last_check_ok       boolean,
  last_check_detail   text,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, label)
);
CREATE INDEX ai_providers_ws ON ai_providers(workspace_id, enabled, priority);

CREATE TABLE ai_budgets (
  workspace_id             uuid PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  daily_token_limit        int NOT NULL DEFAULT 100000 CHECK (daily_token_limit >= 0),
  monthly_token_limit      bigint NOT NULL DEFAULT 2000000 CHECK (monthly_token_limit >= 0),
  daily_cost_limit_usd     numeric(12,4) CHECK (daily_cost_limit_usd >= 0),
  monthly_cost_limit_usd   numeric(12,4) CHECK (monthly_cost_limit_usd >= 0),
  max_output_tokens        int NOT NULL DEFAULT 1500 CHECK (max_output_tokens BETWEEN 64 AND 16000),
  updated_at               timestamptz NOT NULL DEFAULT now()
);

-- One row per model call. 'pending' rows reserve budget while a call is in flight.
CREATE TABLE ai_usage (
  id              bigserial PRIMARY KEY,
  workspace_id    uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  provider_id     uuid REFERENCES ai_providers(id) ON DELETE SET NULL,
  provider_kind   text,
  model           text,
  agent           text,
  purpose         text NOT NULL,
  status          text NOT NULL CHECK (status IN ('pending','ok','error','blocked')),
  reserved_tokens int NOT NULL DEFAULT 0,
  input_tokens    int NOT NULL DEFAULT 0,
  output_tokens   int NOT NULL DEFAULT 0,
  cost_usd        numeric(14,6),
  error           text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  finished_at     timestamptz
);
CREATE INDEX ai_usage_ws_time ON ai_usage(workspace_id, created_at);

CREATE TABLE agent_settings (
  workspace_id  uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  agent         text NOT NULL CHECK (agent IN ('commander','scout','creative','boost','tracker','publisher','guardian')),
  enabled       boolean NOT NULL DEFAULT true,
  tier_override text CHECK (tier_override IN ('light','strong')),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, agent)
);

CREATE TABLE agent_approvals (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  agent         text NOT NULL,
  tool          text NOT NULL,
  input         jsonb NOT NULL,
  input_hash    text NOT NULL,
  reason        text NOT NULL,
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','executed','failed','expired')),
  conversation_id uuid,
  mission_id    uuid,
  requested_at  timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL DEFAULT now() + interval '7 days',
  decided_at    timestamptz,
  decided_by    uuid REFERENCES users(id),
  result        jsonb
);
-- Duplicate-operation prevention: one open request per identical action.
CREATE UNIQUE INDEX agent_approvals_open_uq ON agent_approvals(workspace_id, input_hash) WHERE status IN ('pending','approved');
CREATE INDEX agent_approvals_ws ON agent_approvals(workspace_id, status, requested_at DESC);

CREATE TABLE agent_tool_calls (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  agent           text NOT NULL,
  tool            text NOT NULL,
  input           jsonb NOT NULL,
  status          text NOT NULL CHECK (status IN ('ok','denied','invalid','error','needs_approval','unavailable')),
  result          jsonb,
  error           text,
  approval_id     uuid REFERENCES agent_approvals(id) ON DELETE SET NULL,
  conversation_id uuid,
  mission_id      uuid,
  duration_ms     int,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX agent_tool_calls_ws ON agent_tool_calls(workspace_id, created_at DESC);
