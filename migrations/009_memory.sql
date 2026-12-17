-- MVP 3 Phase E: shared business memory with full-text retrieval and de-duplication.
CREATE TABLE agent_memories (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  kind          text NOT NULL CHECK (kind IN ('preference','business','product','campaign','finding','strategy','result','summary')),
  content       text NOT NULL CHECK (length(content) BETWEEN 3 AND 1200),
  source        text NOT NULL CHECK (source IN ('owner','conversation','mission','bot','system','agent')),
  source_id     text,
  importance    int NOT NULL DEFAULT 3 CHECK (importance BETWEEN 1 AND 5),
  pinned        boolean NOT NULL DEFAULT false,
  content_hash  text NOT NULL,
  tsv           tsvector GENERATED ALWAYS AS (to_tsvector('english', content)) STORED,
  use_count     int NOT NULL DEFAULT 0,
  last_used_at  timestamptz,
  expires_at    timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, content_hash)
);
CREATE INDEX agent_memories_tsv ON agent_memories USING gin(tsv);
CREATE INDEX agent_memories_ws ON agent_memories(workspace_id, pinned DESC, importance DESC, updated_at DESC);
