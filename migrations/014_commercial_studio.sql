-- MVP 4 Phase E: Torch Commercial Studio (scene-based commercials rendered on the worker with FFmpeg/Sharp).
CREATE TABLE commercial_projects (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name         text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  template     text,
  timeline     jsonb NOT NULL,
  version      int NOT NULL DEFAULT 1,
  created_by   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX commercial_projects_ws ON commercial_projects(workspace_id, updated_at DESC);

CREATE TABLE commercial_renders (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id   uuid NOT NULL REFERENCES commercial_projects(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  project_version int NOT NULL,
  language     text,
  preset       text NOT NULL,
  asset_id     uuid NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  srt          text,
  status       text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','done','failed')),
  error        text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  finished_at  timestamptz
);
CREATE INDEX commercial_renders_p ON commercial_renders(project_id, created_at DESC);
