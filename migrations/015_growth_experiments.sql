-- MVP 4 Phase F: organic growth experiments. Arms group real posts; results come only from stored provider/owner metrics.
CREATE TABLE growth_experiments (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id   uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name           text NOT NULL,
  hypothesis     text NOT NULL,
  variable       text NOT NULL CHECK (variable IN ('angle','caption','hook','cta','thumbnail','format','posting_time')),
  metric         text NOT NULL CHECK (metric IN ('engagement_rate','click_rate','views','avg_view_pct')),
  provider       text NOT NULL,
  campaign_id    uuid REFERENCES campaigns(id) ON DELETE SET NULL,
  min_exposure   int  NOT NULL DEFAULT 300 CHECK (min_exposure BETWEEN 0 AND 10000000),
  maturity_hours int  NOT NULL DEFAULT 72 CHECK (maturity_hours BETWEEN 1 AND 720),
  status         text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','running','concluded','inconclusive','cancelled')),
  result         jsonb,
  evaluated_at   timestamptz,
  concluded_at   timestamptz,
  created_by     text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id)
);
CREATE INDEX growth_experiments_ws_idx ON growth_experiments(workspace_id, created_at DESC);
CREATE INDEX growth_experiments_open_idx ON growth_experiments(status) WHERE status IN ('draft','running');

CREATE TABLE growth_experiment_posts (
  experiment_id uuid NOT NULL,
  workspace_id  uuid NOT NULL,
  arm           text NOT NULL CHECK (arm IN ('A','B','C','D')),
  post_id       uuid NOT NULL,
  note          text,
  PRIMARY KEY (experiment_id, post_id),
  UNIQUE (post_id),
  FOREIGN KEY (workspace_id, experiment_id) REFERENCES growth_experiments(workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, post_id) REFERENCES posts(workspace_id, id) ON DELETE CASCADE
);
