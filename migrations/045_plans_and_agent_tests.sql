-- What Torch drafts from the owner's own words. A plan is only a proposal: nothing exists or runs until a person creates it.
CREATE TABLE builder_plans (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  request      text NOT NULL CHECK (length(request) BETWEEN 15 AND 3000),
  -- Set when the owner asks for a change to a workflow that exists; base_version keeps newer edits from being overwritten.
  workflow_id  uuid REFERENCES workflows(id) ON DELETE CASCADE,
  base_version int,
  status       text NOT NULL DEFAULT 'writing' CHECK (status IN ('writing','ready','creating','created','failed','discarded')),
  plan         jsonb,
  error        text,
  agent_id     uuid REFERENCES custom_agents(id) ON DELETE SET NULL,
  made         jsonb NOT NULL DEFAULT '{}',
  asked_by     text NOT NULL,
  user_id      uuid REFERENCES users(id) ON DELETE SET NULL,
  tokens       int NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX builder_plans_ws ON builder_plans(workspace_id, created_at DESC);
-- Example questions an agent must handle well, with what a good answer has.
CREATE TABLE agent_tests (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  agent_id     uuid NOT NULL REFERENCES custom_agents(id) ON DELETE CASCADE,
  name         text NOT NULL,
  message      text NOT NULL,
  checks       jsonb NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX agent_tests_agent ON agent_tests(agent_id);
CREATE TABLE agent_test_runs (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  agent_id     uuid NOT NULL REFERENCES custom_agents(id) ON DELETE CASCADE,
  version      int NOT NULL,
  status       text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','done','failed')),
  score        int,
  passed       boolean,
  results      jsonb NOT NULL DEFAULT '[]',
  error        text,
  tokens       int NOT NULL DEFAULT 0,
  user_id      uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX agent_test_runs_agent ON agent_test_runs(agent_id, created_at DESC);
CREATE UNIQUE INDEX agent_test_runs_one ON agent_test_runs(agent_id) WHERE status IN ('queued','running');
ALTER TABLE custom_agents ADD COLUMN pass_mark int NOT NULL DEFAULT 80 CHECK (pass_mark BETWEEN 1 AND 100);
