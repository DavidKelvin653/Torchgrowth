-- The guided start: what a person answered, the direction they chose and what happened at each step. It belongs to one person in one business.
-- To undo: DROP TABLE path_events, path_steps, paths;
CREATE TABLE paths (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status       text NOT NULL DEFAULT 'asking' CHECK (status IN ('asking','active','paused','left')),
  answers      jsonb NOT NULL DEFAULT '{}',
  direction    jsonb,
  launch_on    date,
  started_at   timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id),
  CHECK (status = 'asking' OR direction IS NOT NULL)
);
CREATE UNIQUE INDEX paths_asking ON paths(workspace_id, user_id) WHERE status = 'asking';
CREATE UNIQUE INDEX paths_open ON paths(workspace_id, user_id) WHERE status IN ('active','paused');
CREATE TABLE path_steps (
  path_id      uuid NOT NULL,
  workspace_id uuid NOT NULL,
  n            int NOT NULL CHECK (n BETWEEN 1 AND 8),
  state        text NOT NULL DEFAULT 'planned' CHECK (state IN ('planned','active','blocked','complete','skipped')),
  plan_on      date,
  blocker      text CHECK (length(blocker) <= 500),
  work         text CHECK (length(work) <= 8000),
  PRIMARY KEY (path_id, n),
  FOREIGN KEY (workspace_id, path_id) REFERENCES paths(workspace_id, id) ON DELETE CASCADE
);
-- Only ever added to, so a change of direction or a second try never erases what was done.
CREATE TABLE path_events (
  id           bigserial PRIMARY KEY,
  path_id      uuid NOT NULL,
  workspace_id uuid NOT NULL,
  n            int CHECK (n BETWEEN 1 AND 8),
  kind         text NOT NULL CHECK (kind IN ('chosen','done','stuck','moved','skipped','reopened','edited','paused','resumed','left','returned')),
  -- Who says so: the person, or a record in Torch.
  source       text NOT NULL DEFAULT 'person' CHECK (source IN ('person','record')),
  detail       text CHECK (length(detail) <= 8000),
  created_at   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, path_id) REFERENCES paths(workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX path_events_path ON path_events(path_id, id);
