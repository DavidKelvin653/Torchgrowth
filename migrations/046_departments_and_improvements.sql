-- A department is a group of agents with one goal, shared notes and one budget. Its work runs as missions.
CREATE TABLE departments (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name         text NOT NULL CHECK (length(name) BETWEEN 2 AND 60),
  icon         text NOT NULL DEFAULT '🏢',
  goal         text NOT NULL CHECK (length(goal) BETWEEN 10 AND 2000),
  measures     text[] NOT NULL DEFAULT '{}',
  -- Built-in agents and custom:<id>. Empty: the Commander chooses.
  members      text[] NOT NULL DEFAULT '{}',
  notes        text NOT NULL DEFAULT '' CHECK (length(notes) <= 8000),
  every_hours  int NOT NULL DEFAULT 24 CHECK (every_hours BETWEEN 6 AND 720),
  status       text NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','archived')),
  created_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX departments_name ON departments(workspace_id, lower(name)) WHERE status <> 'archived';
-- resume_at: a department that reached its limit goes on by itself when the new day or month starts.
ALTER TABLE missions ADD COLUMN department_id uuid REFERENCES departments(id) ON DELETE SET NULL, ADD COLUMN resume_at timestamptz;
CREATE INDEX missions_department ON missions(department_id) WHERE department_id IS NOT NULL;
ALTER TABLE mission_tasks ADD COLUMN blocker text;
-- One report for every run, so an earlier result is not lost when the next run ends.
CREATE TABLE mission_reports (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  mission_id   uuid NOT NULL REFERENCES missions(id) ON DELETE CASCADE,
  run_no       int NOT NULL,
  status       text NOT NULL,
  outcome      text NOT NULL,
  blockers     text[] NOT NULL DEFAULT '{}',
  tasks_done   int NOT NULL,
  tasks_total  int NOT NULL,
  tokens       bigint NOT NULL DEFAULT 0,
  cost_usd     numeric(14,6),
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (mission_id, run_no)
);
ALTER TABLE ai_limits DROP CONSTRAINT ai_limits_scope_check;
ALTER TABLE ai_limits ADD CONSTRAINT ai_limits_scope_check CHECK (scope IN ('global','user','agent','mission','campaign','provider','department'));
-- One warning for each limit, period and level.
CREATE TABLE ai_limit_alerts (
  id           bigserial PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  limit_name   text NOT NULL,
  period       text NOT NULL,
  level        int NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, limit_name, period, level)
);
-- What an agent's work was like: how long it took, why it failed, what a person thought of it.
ALTER TABLE custom_agent_runs ADD COLUMN latency_ms int, ADD COLUMN error_code text, ADD COLUMN feedback smallint CHECK (feedback IN (-1, 1)), ADD COLUMN feedback_note text;
ALTER TABLE custom_agent_runs DROP CONSTRAINT custom_agent_runs_trigger_check;
ALTER TABLE custom_agent_runs ADD CONSTRAINT custom_agent_runs_trigger_check CHECK (trigger IN ('playground','arena','team','consult','schedule','workflow','mission'));
-- A better version that Torch wrote and compared. The agent keeps its version until a person takes the new one.
CREATE TABLE agent_improvements (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  agent_id     uuid NOT NULL REFERENCES custom_agents(id) ON DELETE CASCADE,
  base_version int NOT NULL,
  status       text NOT NULL DEFAULT 'writing' CHECK (status IN ('writing','ready','not_better','applied','discarded','failed')),
  wish         text NOT NULL DEFAULT '',
  evidence     jsonb NOT NULL DEFAULT '{}',
  config       jsonb,
  summary      text,
  -- What it would need and does not get by itself: more tools, a stronger model.
  wants        jsonb NOT NULL DEFAULT '[]',
  base_run     uuid REFERENCES agent_test_runs(id) ON DELETE SET NULL,
  new_run      uuid REFERENCES agent_test_runs(id) ON DELETE SET NULL,
  error        text,
  asked_by     text NOT NULL,
  user_id      uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX agent_improvements_one ON agent_improvements(agent_id) WHERE status IN ('writing','ready');
ALTER TABLE agent_test_runs ADD COLUMN improvement_id uuid REFERENCES agent_improvements(id) ON DELETE CASCADE;
-- Until now this list held only the first seven agents, so a mission that gave work to Sales, Support, SEO and others could not be planned.
ALTER TABLE mission_tasks DROP CONSTRAINT mission_tasks_agent_check;
ALTER TABLE mission_tasks ADD CONSTRAINT mission_tasks_agent_check CHECK (agent ~ '^([a-z]{2,30}|custom:[0-9a-f-]{36})$');
