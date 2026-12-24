-- Dream Engine: preferences, Business DNA, autonomy, proposals, simulations, briefings, pages.
CREATE TABLE user_prefs (
  user_id    uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  theme      text NOT NULL DEFAULT 'dark' CHECK (theme IN ('dark','light','system')),
  pins       text[] NOT NULL DEFAULT '{}' CHECK (cardinality(pins) <= 8),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- What the business is. Agents may only suggest (inferred/assumption); only the owner can verify.
CREATE TABLE business_dna (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  category     text NOT NULL CHECK (category IN ('objective','offer','pricing','audience','behaviour','brand','voice','competitor','positioning','finance','budget','constraint','worked','failed','feedback','risk')),
  statement    text NOT NULL CHECK (length(statement) BETWEEN 3 AND 600),
  certainty    text NOT NULL CHECK (certainty IN ('verified','inferred','assumption')),
  source       text NOT NULL,
  evidence     text CHECK (length(evidence) <= 600),
  statement_hash text NOT NULL,
  confirmed_by uuid REFERENCES users(id),
  confirmed_at timestamptz,
  rejected_at  timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CHECK (certainty <> 'verified' OR confirmed_by IS NOT NULL),
  UNIQUE (workspace_id, category, statement_hash)
);

CREATE TABLE autonomy_policies (
  workspace_id      uuid PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  level             text NOT NULL DEFAULT 'operator' CHECK (level IN ('advisor','assistant','operator','autopilot','executive')),
  granted_tools     text[] NOT NULL DEFAULT '{}',
  max_auto_per_day  int NOT NULL DEFAULT 5 CHECK (max_auto_per_day BETWEEN 0 AND 50),
  mission_token_cap int NOT NULL DEFAULT 60000 CHECK (mission_token_cap BETWEEN 1000 AND 500000),
  active_from       time,
  active_to         time,
  expires_at        timestamptz,
  updated_by        uuid REFERENCES users(id),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CHECK (level IN ('advisor','assistant','operator') OR expires_at IS NOT NULL)
);

-- "Ready for your review": structured, evidence-backed proposals. Approving runs the stored action once.
CREATE TABLE proposals (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  origin        text NOT NULL CHECK (origin IN ('radar','doctor','agent','simulator')),
  agent         text NOT NULL,
  kind          text NOT NULL,
  title         text NOT NULL CHECK (length(title) BETWEEN 3 AND 160),
  discovered    text NOT NULL,
  prepared      text NOT NULL,
  why           text NOT NULL,
  impact        text NOT NULL,
  resources     text NOT NULL,
  evidence      jsonb NOT NULL DEFAULT '[]',
  risks         text NOT NULL,
  risk_class    text NOT NULL CHECK (risk_class IN ('low','medium','high')),
  scores        jsonb NOT NULL,
  rank          numeric NOT NULL,
  action        jsonb NOT NULL,
  dedupe_key    text NOT NULL,
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','revision','approved','executed','failed','rejected','expired')),
  owner_note    text CHECK (length(owner_note) <= 1000),
  metric        text,
  baseline      numeric,
  baseline_at   timestamptz,
  measured      numeric,
  measured_at   timestamptz,
  result        jsonb,
  decided_by    text,
  decided_at    timestamptz,
  expires_at    timestamptz NOT NULL DEFAULT now() + interval '30 days',
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX proposals_open ON proposals(workspace_id, dedupe_key) WHERE status IN ('pending','revision','approved');
CREATE INDEX proposals_ws ON proposals(workspace_id, status, rank DESC);

CREATE TABLE simulations (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name         text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  template     text NOT NULL,
  inputs       jsonb NOT NULL,
  result       jsonb NOT NULL,
  created_by   uuid REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX simulations_ws ON simulations(workspace_id, created_at DESC);

CREATE TABLE briefings (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  period       text NOT NULL CHECK (period IN ('daily','weekly')),
  local_date   date NOT NULL,
  data         jsonb NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, period, local_date)
);
CREATE TABLE briefing_settings (
  workspace_id uuid PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  daily        boolean NOT NULL DEFAULT true,
  weekly       boolean NOT NULL DEFAULT true,
  hour         int NOT NULL DEFAULT 7 CHECK (hour BETWEEN 0 AND 23)
);

CREATE TABLE site_pages (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  slug            text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{2,60}$'),
  title           text NOT NULL CHECK (length(title) BETWEEN 2 AND 120),
  template        text NOT NULL,
  current_version int NOT NULL DEFAULT 1,
  live_version    int,
  published_by    uuid REFERENCES users(id),
  published_at    timestamptz,
  views           int NOT NULL DEFAULT 0,
  created_by      text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id)
);
CREATE TABLE site_page_versions (
  page_id    uuid NOT NULL REFERENCES site_pages(id) ON DELETE CASCADE,
  version    int NOT NULL,
  content    jsonb NOT NULL,
  note       text CHECK (length(note) <= 200),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (page_id, version)
);
CREATE TABLE site_submissions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  page_id      uuid NOT NULL,
  contact_id   uuid REFERENCES contacts(id) ON DELETE SET NULL,
  answers      jsonb NOT NULL,
  marketing_consent boolean NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, page_id) REFERENCES site_pages(workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX site_submissions_page ON site_submissions(page_id, created_at DESC);
