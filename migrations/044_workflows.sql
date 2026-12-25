-- Workflows: a checked list of steps the worker carries out. Every finished step is stored, so a restart continues and never repeats.
CREATE TABLE workflows (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name            text NOT NULL CHECK (length(name) BETWEEN 2 AND 80),
  status          text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','off')),
  current_version int NOT NULL DEFAULT 1,
  tested_version  int,
  active_since    timestamptz,
  events_until    timestamptz,
  next_run_at     timestamptz,
  hook_hash       text UNIQUE,
  capped_on       date,
  created_by      uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX workflows_ws ON workflows(workspace_id);
CREATE TABLE workflow_versions (
  workflow_id  uuid NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  version      int NOT NULL,
  definition   jsonb NOT NULL,
  created_by   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workflow_id, version)
);
CREATE TABLE workflow_runs (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workflow_id  uuid NOT NULL,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  version      int NOT NULL,
  -- What started it. The same event, time or call can never start it twice.
  trigger_key  text NOT NULL,
  input        jsonb NOT NULL DEFAULT '{}',
  -- Erasing the customer who started it erases the whole record.
  contact_id   uuid REFERENCES contacts(id) ON DELETE CASCADE,
  dry          boolean NOT NULL DEFAULT false,
  status       text NOT NULL DEFAULT 'running' CHECK (status IN ('running','waiting','paused','done','stopped','failed','cancelled')),
  failing      text,
  outcome      text,
  steps_used   int NOT NULL DEFAULT 0,
  tokens       int NOT NULL DEFAULT 0,
  wake_at      timestamptz,
  nudge        boolean NOT NULL DEFAULT false,
  lease        uuid,
  lease_until  timestamptz,
  started_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  finished_at  timestamptz,
  UNIQUE (workflow_id, trigger_key),
  FOREIGN KEY (workflow_id, version) REFERENCES workflow_versions(workflow_id, version) ON DELETE CASCADE
);
CREATE INDEX workflow_runs_open ON workflow_runs(status, wake_at) WHERE status IN ('running','waiting');
CREATE INDEX workflow_runs_ws ON workflow_runs(workspace_id, created_at DESC);
CREATE TABLE workflow_steps (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id       uuid NOT NULL REFERENCES workflow_runs(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  path         text NOT NULL,
  step_id      text NOT NULL,
  kind         text NOT NULL,
  title        text NOT NULL,
  status       text NOT NULL DEFAULT 'running' CHECK (status IN ('running','waiting','done','skipped','failed','unclear','shown','cancelled')),
  attempt      int NOT NULL DEFAULT 1,
  input        jsonb,
  output       jsonb,
  error        text,
  approval_id  uuid REFERENCES agent_approvals(id) ON DELETE SET NULL,
  wake_at      timestamptz,
  started_at   timestamptz NOT NULL DEFAULT now(),
  finished_at  timestamptz,
  UNIQUE (run_id, path)
);
CREATE INDEX workflow_steps_approval ON workflow_steps(approval_id) WHERE approval_id IS NOT NULL;
ALTER TABLE custom_agent_runs DROP CONSTRAINT custom_agent_runs_trigger_check;
ALTER TABLE custom_agent_runs ADD CONSTRAINT custom_agent_runs_trigger_check CHECK (trigger IN ('playground','arena','team','consult','schedule','workflow'));
