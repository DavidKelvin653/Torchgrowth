-- One key for each press of a button. When the answer is lost on a weak network, pressing again gives the first answer
-- instead of doing the work twice. Kept for one day.
CREATE TABLE action_keys (
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id           uuid NOT NULL,
  path         text NOT NULL,
  state        text NOT NULL DEFAULT 'running' CHECK (state IN ('running','done','unclear')),
  answer       jsonb,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, workspace_id, id)
);
CREATE INDEX action_keys_old ON action_keys(created_at);
