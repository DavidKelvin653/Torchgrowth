-- MVP 4 Phase D: multi-brand management. Each workspace is an isolated brand; audiences are brand-scoped.
CREATE TABLE brand_audiences (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name         text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  description  text NOT NULL DEFAULT '' CHECK (length(description) <= 1000),
  locations    text[] NOT NULL DEFAULT '{}',
  age_range    text CHECK (age_range ~ '^\d{2}-\d{2}\+?$|^\d{2}\+$'),
  interests    text[] NOT NULL DEFAULT '{}',
  platforms    text[] NOT NULL DEFAULT '{}',
  is_primary   boolean NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, name)
);
CREATE UNIQUE INDEX brand_audiences_primary ON brand_audiences(workspace_id) WHERE is_primary;
