-- S4: Torch Agent Builder. Owner-made agents run on the shared engine under the same Guardian rules.
CREATE TABLE custom_agents (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  handle          text NOT NULL CHECK (handle ~ '^[a-z][a-z0-9-]{1,30}$'),
  name            text NOT NULL CHECK (length(name) BETWEEN 2 AND 60),
  icon            text NOT NULL DEFAULT '✨' CHECK (length(icon) <= 4),
  color           text NOT NULL DEFAULT '#2DD4BF' CHECK (color ~ '^#[0-9A-Fa-f]{6}$'),
  status          text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','archived')),
  current_version int NOT NULL DEFAULT 1,
  last_scheduled_at timestamptz,
  created_by      uuid NOT NULL REFERENCES users(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, handle),
  UNIQUE (workspace_id, id)
);
CREATE TABLE custom_agent_versions (
  agent_id   uuid NOT NULL REFERENCES custom_agents(id) ON DELETE CASCADE,
  version    int  NOT NULL,
  config     jsonb NOT NULL,
  note       text CHECK (length(note) <= 300),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agent_id, version)
);
CREATE TABLE knowledge_docs (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  agent_id     uuid NOT NULL,
  title        text NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
  chars        int  NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, agent_id) REFERENCES custom_agents(workspace_id, id) ON DELETE CASCADE
);
CREATE TABLE knowledge_chunks (
  id        bigserial PRIMARY KEY,
  doc_id    uuid NOT NULL REFERENCES knowledge_docs(id) ON DELETE CASCADE,
  agent_id  uuid NOT NULL,
  idx       int  NOT NULL,
  content   text NOT NULL,
  tsv       tsvector GENERATED ALWAYS AS (to_tsvector('simple', content)) STORED
);
CREATE INDEX knowledge_chunks_tsv ON knowledge_chunks USING gin(tsv);
CREATE INDEX knowledge_chunks_agent ON knowledge_chunks(agent_id);
CREATE TABLE custom_agent_runs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  agent_id    uuid NOT NULL REFERENCES custom_agents(id) ON DELETE CASCADE,
  version     int  NOT NULL,
  trigger     text NOT NULL CHECK (trigger IN ('playground','arena','team','schedule','consult')),
  input       text NOT NULL,
  output      text,
  tools_used  text[] NOT NULL DEFAULT '{}',
  tokens      int,
  status      text NOT NULL CHECK (status IN ('ok','error')),
  error       text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX custom_agent_runs_agent ON custom_agent_runs(agent_id, created_at DESC);
