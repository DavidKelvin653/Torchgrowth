-- A model that is overloaded or has used up its limit rests for a while, so that work goes to another allowed model at once.
CREATE TABLE ai_model_health (
  provider_id uuid NOT NULL REFERENCES ai_providers(id) ON DELETE CASCADE,
  model       text NOT NULL,
  fails       int NOT NULL DEFAULT 1,
  rest_until  timestamptz NOT NULL,
  reason      text NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider_id, model)
);
-- The part of the input the provider had remembered. It is cheaper, but the cost here is still counted at the full price.
ALTER TABLE ai_usage ADD COLUMN cached_tokens int NOT NULL DEFAULT 0;
