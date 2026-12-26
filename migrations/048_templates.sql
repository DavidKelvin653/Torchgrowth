-- Templates that one business shares and others add. A shared template holds no private data and no key (src/market/package.ts).
CREATE TABLE templates (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  source          text NOT NULL,                       -- agent:<id> or workflow:<id> of the author's own brand; never shown to others
  author          text NOT NULL CHECK (length(author) BETWEEN 2 AND 60),
  category        text NOT NULL,
  status          text NOT NULL DEFAULT 'new' CHECK (status IN ('new','live','withdrawn','blocked')),
  blocked_why     text CHECK (length(blocked_why) <= 500),
  current_version int,
  -- For later. Everything is free: nothing in Torch sells or charges for a template.
  access          text NOT NULL DEFAULT 'free' CHECK (access IN ('free','premium')),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, source),
  CHECK (status <> 'live' OR current_version IS NOT NULL)
);
CREATE TABLE template_versions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  template_id  uuid NOT NULL REFERENCES templates(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  version      int NOT NULL,
  title        text NOT NULL CHECK (length(title) BETWEEN 3 AND 80),
  summary      text NOT NULL CHECK (length(summary) BETWEEN 10 AND 400),
  changes      text NOT NULL DEFAULT '' CHECK (length(changes) <= 400),
  package      jsonb NOT NULL,
  fingerprint  text NOT NULL,
  status       text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','approved','refused','replaced')),
  reason       text CHECK (length(reason) <= 500),
  decided_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  decided_at   timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (template_id, version)
);
CREATE UNIQUE INDEX template_versions_one_waiting ON template_versions(template_id) WHERE status = 'waiting';
-- What a business added, with the permissions it was shown and agreed to.
CREATE TABLE template_installs (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  template_id  uuid REFERENCES templates(id) ON DELETE SET NULL,
  version      int NOT NULL,
  title        text NOT NULL,
  package      jsonb NOT NULL,
  agreed       jsonb NOT NULL,
  agent_id     uuid REFERENCES custom_agents(id) ON DELETE SET NULL,
  workflows    jsonb NOT NULL DEFAULT '{}',
  created_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX template_installs_ws ON template_installs(workspace_id, template_id);
CREATE INDEX template_installs_template ON template_installs(template_id);
CREATE TABLE template_reports (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  template_id  uuid NOT NULL REFERENCES templates(id) ON DELETE CASCADE,
  version      int NOT NULL,
  reason       text NOT NULL CHECK (reason IN ('unsafe','private_data','misleading','copied','other')),
  details      text NOT NULL DEFAULT '' CHECK (length(details) <= 1000),
  status       text NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX template_reports_one_open ON template_reports(workspace_id, template_id) WHERE status = 'open';
