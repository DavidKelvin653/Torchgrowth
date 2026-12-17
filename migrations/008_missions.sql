-- MVP 3 Phase D: missions (persistent, worker-executed objectives), tasks with dependencies, history.
CREATE TABLE missions (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id     uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  conversation_id  uuid REFERENCES conversations(id) ON DELETE SET NULL,
  created_by       uuid REFERENCES users(id),
  title            text NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  objective        text NOT NULL CHECK (length(objective) BETWEEN 1 AND 4000),
  success_metrics  text[] NOT NULL DEFAULT '{}',
  agents           text[] NOT NULL DEFAULT '{}',
  status           text NOT NULL DEFAULT 'planning' CHECK (status IN ('planning','active','paused','completed','failed','cancelled')),
  -- Operating limits: max tasks per run, max tokens per run, end date. Enforced in code.
  max_tasks        int NOT NULL DEFAULT 6 CHECK (max_tasks BETWEEN 1 AND 12),
  max_tokens_per_run int NOT NULL DEFAULT 60000 CHECK (max_tokens_per_run BETWEEN 1000 AND 2000000),
  ends_at          timestamptz,
  -- Recurring missions (Phase F): run every N hours until ends_at; NULL = one run.
  every_hours      int CHECK (every_hours BETWEEN 6 AND 720),
  next_run_at      timestamptz,
  run_no           int NOT NULL DEFAULT 1,
  run_started_at   timestamptz,
  consecutive_failures int NOT NULL DEFAULT 0,
  outcome          text,
  last_error       text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX missions_ws ON missions(workspace_id, status, updated_at DESC);
CREATE INDEX missions_due ON missions(next_run_at) WHERE status = 'active' AND next_run_at IS NOT NULL;

CREATE TABLE mission_tasks (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mission_id   uuid NOT NULL REFERENCES missions(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  run_no       int NOT NULL,
  seq          int NOT NULL,
  agent        text NOT NULL CHECK (agent IN ('scout','creative','boost','tracker','publisher','guardian','commander')),
  title        text NOT NULL,
  instructions text NOT NULL,
  depends_on   int[] NOT NULL DEFAULT '{}',
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','running','done','failed','skipped')),
  result       text,
  tool_events  jsonb NOT NULL DEFAULT '[]',
  attempts     int NOT NULL DEFAULT 0,
  error        text,
  tokens       int NOT NULL DEFAULT 0,
  started_at   timestamptz,
  finished_at  timestamptz,
  UNIQUE (mission_id, run_no, seq)
);
CREATE INDEX mission_tasks_m ON mission_tasks(mission_id, run_no, seq);

CREATE TABLE mission_events (
  id          bigserial PRIMARY KEY,
  mission_id  uuid NOT NULL REFERENCES missions(id) ON DELETE CASCADE,
  kind        text NOT NULL,
  message     text NOT NULL,
  data        jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX mission_events_m ON mission_events(mission_id, id DESC);

ALTER TABLE ai_usage ADD COLUMN mission_id uuid REFERENCES missions(id) ON DELETE SET NULL;
CREATE INDEX ai_usage_mission ON ai_usage(mission_id) WHERE mission_id IS NOT NULL;
ALTER TABLE agent_approvals ADD CONSTRAINT agent_approvals_mission_fk FOREIGN KEY (mission_id) REFERENCES missions(id) ON DELETE SET NULL;

-- Team/Debate: specialist contributions (findings, proposals, critiques) attached to the Commander's synthesis message.
ALTER TABLE messages ADD COLUMN contributions jsonb NOT NULL DEFAULT '[]';
ALTER TABLE messages ADD COLUMN mission_id uuid REFERENCES missions(id) ON DELETE SET NULL;
