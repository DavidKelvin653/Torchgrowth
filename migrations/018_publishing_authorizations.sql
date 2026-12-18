-- MVP 4 Phase I: controlled autonomous publishing. A campaign publishes without per-post approval only under an
-- active authorization whose constraints are re-checked when a post is prepared and again immediately before sending.
ALTER TABLE campaigns ADD COLUMN auto_requires_authorization boolean NOT NULL DEFAULT false;

CREATE TABLE publishing_authorizations (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id       uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  campaign_id        uuid NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  connection_ids     uuid[] NOT NULL,
  angles             text[] NOT NULL,
  content_types      text[] NOT NULL,
  max_daily          int  NOT NULL CHECK (max_daily BETWEEN 1 AND 10),
  max_weekly         int  NOT NULL CHECK (max_weekly BETWEEN 1 AND 50),
  window_start       time NOT NULL,
  window_end         time NOT NULL,
  timezone           text NOT NULL,
  starts_at          timestamptz NOT NULL DEFAULT now(),
  expires_at         timestamptz NOT NULL,
  ai_cost_limit_usd  numeric(12,4) CHECK (ai_cost_limit_usd >= 0),
  safety             text[] NOT NULL,
  policy_version     int  NOT NULL,
  policy_fingerprint text NOT NULL,
  status             text NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','revoked','expired','needs_renewal','superseded')),
  status_reason      text,
  created_by         uuid NOT NULL REFERENCES users(id),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CHECK (window_start < window_end),
  CHECK (expires_at > starts_at)
);
CREATE UNIQUE INDEX publishing_authorizations_open_uq ON publishing_authorizations(campaign_id) WHERE status IN ('active','paused');
CREATE INDEX publishing_authorizations_ws_idx ON publishing_authorizations(workspace_id, created_at DESC);

-- Which authorization auto-approved a post. Cleared when the post is handed back to the owner, so an owner approval
-- afterwards is not mistaken for an autonomous one (approved revisions themselves are immutable).
ALTER TABLE posts ADD COLUMN auto_authorization_id uuid REFERENCES publishing_authorizations(id) ON DELETE SET NULL;
