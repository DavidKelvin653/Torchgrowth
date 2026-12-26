-- What one custom agent remembers. The memory of the business (agent_memories) stays shared; this is only for the agent itself.
ALTER TABLE custom_agents ADD COLUMN memory_on boolean NOT NULL DEFAULT true, ADD COLUMN memory_days int NOT NULL DEFAULT 365 CHECK (memory_days IN (30, 90, 365));
-- Its earlier work is the run history that exists already; this makes it possible to find similar work.
ALTER TABLE custom_agent_runs ADD COLUMN tsv tsvector GENERATED ALWAYS AS (to_tsvector('simple', left(input, 4000))) STORED;
CREATE INDEX custom_agent_runs_tsv ON custom_agent_runs USING gin(tsv);

CREATE TABLE agent_notes (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  agent_id     uuid NOT NULL REFERENCES custom_agents(id) ON DELETE CASCADE,
  -- owner: said or kept by a person, never expires. The others go after custom_agents.memory_days.
  kind         text NOT NULL CHECK (kind IN ('owner','feedback','refused','approved','lesson')),
  content      text NOT NULL CHECK (length(content) BETWEEN 3 AND 900),
  -- The answer or approval it came from.
  source_id    uuid,
  times        int NOT NULL DEFAULT 1,
  created_by   text NOT NULL,
  tsv          tsvector GENERATED ALWAYS AS (to_tsvector('simple', content)) STORED,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (agent_id, content)
);
CREATE INDEX agent_notes_agent ON agent_notes(agent_id, updated_at DESC);
CREATE INDEX agent_notes_tsv ON agent_notes USING gin(tsv);
