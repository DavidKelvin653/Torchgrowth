-- MVP 4 Phase C: strict enforcement. Atomic token+cost reservations per scope, provider suspension on unexpected
-- usage, append-only audit trail, per-agent action limits.
ALTER TABLE ai_usage ADD COLUMN reserved_input int NOT NULL DEFAULT 0,
                     ADD COLUMN reserved_output int NOT NULL DEFAULT 0,
                     ADD COLUMN reserved_cost_usd numeric(14,6) NOT NULL DEFAULT 0,
                     ADD COLUMN user_id uuid,
                     ADD COLUMN campaign_id uuid;
CREATE INDEX ai_usage_pending ON ai_usage(created_at) WHERE status = 'pending';

ALTER TABLE ai_providers ADD COLUMN suspended_at timestamptz, ADD COLUMN suspended_reason text;

-- Additional limits by scope. workspace_id NULL + scope 'global' = whole installation.
CREATE TABLE ai_limits (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id     uuid REFERENCES workspaces(id) ON DELETE CASCADE,
  scope            text NOT NULL CHECK (scope IN ('global','user','agent','mission','campaign','provider')),
  scope_key        text NOT NULL DEFAULT '',
  daily_tokens     bigint CHECK (daily_tokens >= 0),
  monthly_tokens   bigint CHECK (monthly_tokens >= 0),
  daily_cost_usd   numeric(12,4) CHECK (daily_cost_usd >= 0),
  monthly_cost_usd numeric(12,4) CHECK (monthly_cost_usd >= 0),
  created_at       timestamptz NOT NULL DEFAULT now(),
  CHECK ((scope = 'global') = (workspace_id IS NULL))
);
CREATE UNIQUE INDEX ai_limits_uq ON ai_limits(COALESCE(workspace_id, '00000000-0000-0000-0000-000000000000'::uuid), scope, scope_key);

ALTER TABLE agent_settings ADD COLUMN daily_action_limit int NOT NULL DEFAULT 30 CHECK (daily_action_limit BETWEEN 0 AND 1000);

-- Audit trail is append-only. The only permitted change is detaching rows from a deleted workspace.
CREATE FUNCTION audit_events_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.workspace_id IS NOT NULL AND NEW.workspace_id IS NULL
     AND NEW.id = OLD.id AND NEW.actor = OLD.actor AND NEW.action = OLD.action
     AND NEW.entity_type IS NOT DISTINCT FROM OLD.entity_type AND NEW.entity_id IS NOT DISTINCT FROM OLD.entity_id
     AND NEW.metadata IS NOT DISTINCT FROM OLD.metadata AND NEW.created_at = OLD.created_at THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'audit_events is append-only';
END $$;
CREATE TRIGGER audit_events_append_only BEFORE UPDATE OR DELETE ON audit_events FOR EACH ROW EXECUTE FUNCTION audit_events_append_only();
