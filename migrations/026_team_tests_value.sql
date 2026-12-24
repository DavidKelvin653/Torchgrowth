-- Team roles and invitations, page and email A/B tests, first-run tour.
ALTER TABLE users DROP CONSTRAINT users_role_check, ADD CONSTRAINT users_role_check CHECK (role IN ('owner','member'));
ALTER TABLE workspace_members DROP CONSTRAINT workspace_members_role_check, ADD CONSTRAINT workspace_members_role_check CHECK (role IN ('owner','manager','editor','viewer'));
ALTER TABLE workspace_members ALTER COLUMN role SET DEFAULT 'viewer';
ALTER TABLE workspace_members ADD COLUMN joined_at timestamptz NOT NULL DEFAULT now();

CREATE TABLE workspace_invites (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  email        text NOT NULL,
  role         text NOT NULL CHECK (role IN ('manager','editor','viewer')),
  token_hash   text NOT NULL UNIQUE,
  invited_by   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL DEFAULT now() + interval '7 days',
  accepted_at  timestamptz,
  revoked_at   timestamptz
);
CREATE UNIQUE INDEX workspace_invites_open ON workspace_invites(workspace_id, email) WHERE accepted_at IS NULL AND revoked_at IS NULL;

ALTER TABLE user_prefs ADD COLUMN tour_done boolean NOT NULL DEFAULT false;

CREATE TABLE page_experiments (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  page_id      uuid NOT NULL,
  hypothesis   text NOT NULL CHECK (length(hypothesis) BETWEEN 5 AND 300),
  version_a    int NOT NULL,
  version_b    int NOT NULL CHECK (version_b <> version_a),
  min_visitors int NOT NULL CHECK (min_visitors BETWEEN 100 AND 100000),
  visitors_a   int NOT NULL DEFAULT 0,
  visitors_b   int NOT NULL DEFAULT 0,
  status       text NOT NULL DEFAULT 'running' CHECK (status IN ('running','concluded','stopped')),
  winner       text CHECK (winner IN ('A','B')),
  p_value      numeric,
  verdict      text,
  started_by   uuid REFERENCES users(id),
  started_at   timestamptz NOT NULL DEFAULT now(),
  ended_at     timestamptz,
  FOREIGN KEY (workspace_id, page_id) REFERENCES site_pages(workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (page_id, version_a) REFERENCES site_page_versions(page_id, version),
  FOREIGN KEY (page_id, version_b) REFERENCES site_page_versions(page_id, version)
);
CREATE UNIQUE INDEX page_experiments_running ON page_experiments(page_id) WHERE status='running';
ALTER TABLE site_submissions ADD COLUMN experiment_id uuid REFERENCES page_experiments(id) ON DELETE SET NULL, ADD COLUMN arm text CHECK (arm IN ('A','B'));

ALTER TABLE message_campaigns ADD COLUMN subject_b text CHECK (length(subject_b) BETWEEN 1 AND 150);
ALTER TABLE outbound_messages ADD COLUMN variant text CHECK (variant IN ('A','B'));
