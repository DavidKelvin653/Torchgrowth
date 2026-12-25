-- Tools the owner adds without code: one checked HTTPS call each. They run only through the Guardian, like every other tool.
CREATE TABLE custom_tools (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id       uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  handle             text NOT NULL CHECK (handle ~ '^api_[a-z][a-z0-9_]{1,39}$'),
  version            int NOT NULL DEFAULT 1,
  config             jsonb NOT NULL,
  secret_ciphertext  text,
  secret_key_version int,
  status             text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','off')),
  tested_version     int,
  created_by         uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, handle)
);
CREATE TABLE custom_tool_versions (
  tool_id      uuid NOT NULL REFERENCES custom_tools(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  version      int NOT NULL,
  config       jsonb NOT NULL,
  created_by   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tool_id, version)
);
-- One row per call, written before it is made, so limits hold when several agents call at once.
CREATE TABLE custom_tool_calls (
  id           bigserial PRIMARY KEY,
  tool_id      uuid NOT NULL REFERENCES custom_tools(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  version      int NOT NULL,
  agent        text NOT NULL,
  status       text NOT NULL DEFAULT 'started' CHECK (status IN ('started','ok','error','unclear')),
  http_status  int,
  cost_usd     numeric(10,4) NOT NULL DEFAULT 0,
  ms           int,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX custom_tool_calls_t ON custom_tool_calls(tool_id, created_at DESC);
