-- MVP 4 Phase B: Torch Intelligence Gateway. Model catalogue with capabilities and prices, built-in (installation-
-- funded) providers, per-agent model preferences, workspace opt-in to built-in models.
ALTER TABLE ai_providers ALTER COLUMN workspace_id DROP NOT NULL;
ALTER TABLE ai_providers ADD COLUMN scope text NOT NULL DEFAULT 'workspace' CHECK (scope IN ('workspace','builtin'));
ALTER TABLE ai_providers ADD CONSTRAINT ai_providers_scope_ws CHECK ((scope = 'builtin') = (workspace_id IS NULL));
CREATE UNIQUE INDEX ai_providers_builtin_label ON ai_providers(label) WHERE scope = 'builtin';

CREATE TABLE ai_models (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id         uuid NOT NULL REFERENCES ai_providers(id) ON DELETE CASCADE,
  model_id            text NOT NULL CHECK (length(model_id) BETWEEN 1 AND 120),
  label               text,
  tier                text NOT NULL CHECK (tier IN ('light','standard','strong')),
  supports_tools      boolean NOT NULL DEFAULT true,
  supports_vision     boolean NOT NULL DEFAULT false,
  supports_structured boolean NOT NULL DEFAULT true,
  -- Per-model prices (USD per million tokens); NULL = the provider's prices.
  price_in_per_mtok   numeric(12,4) CHECK (price_in_per_mtok >= 0),
  price_out_per_mtok  numeric(12,4) CHECK (price_out_per_mtok >= 0),
  enabled             boolean NOT NULL DEFAULT true,
  created_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider_id, model_id)
);

ALTER TABLE ai_budgets ADD COLUMN allow_builtin boolean NOT NULL DEFAULT false;
ALTER TABLE agent_settings ADD COLUMN model_ref text CHECK (model_ref ~ '^[0-9a-f-]{36}:.{1,120}$');

-- Conversation compression boundary by message sequence (timestamps can tie within a transaction).
ALTER TABLE conversations ADD COLUMN summarized_through_seq bigint;
