-- MVP 4 Phase G: pre-launch campaigns, waiting-list pages with consent-based email capture, referrals and milestones.
CREATE TABLE launches (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  product_id    uuid NOT NULL,
  name          text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  slug          text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{2,48}$'),
  launch_at     timestamptz NOT NULL,
  objective     text NOT NULL CHECK (objective IN ('waitlist','beta','sales','awareness')),
  headline      text NOT NULL CHECK (length(headline) BETWEEN 1 AND 140),
  summary       text NOT NULL DEFAULT '' CHECK (length(summary) <= 1200),
  beta_enabled  boolean NOT NULL DEFAULT false,
  collect_name  boolean NOT NULL DEFAULT false,
  consent_text  text NOT NULL CHECK (length(consent_text) BETWEEN 20 AND 600),
  privacy_url   text,
  published     boolean NOT NULL DEFAULT false,
  status        text NOT NULL DEFAULT 'planning' CHECK (status IN ('planning','launched','archived')),
  created_by    text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id),
  FOREIGN KEY (workspace_id, product_id) REFERENCES products(workspace_id, id)
);
CREATE INDEX launches_ws_idx ON launches(workspace_id, launch_at DESC);

CREATE TABLE launch_milestones (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  uuid NOT NULL,
  launch_id     uuid NOT NULL,
  kind          text NOT NULL CHECK (kind IN ('teaser','announcement','beta_recruitment','feature_demo','countdown','launch_day','post_launch')),
  title         text NOT NULL,
  due_at        timestamptz NOT NULL,
  caption       text NOT NULL,
  link_id       uuid REFERENCES tracked_links(id) ON DELETE SET NULL,
  post_ids      uuid[] NOT NULL DEFAULT '{}',
  status        text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','drafted','skipped')),
  FOREIGN KEY (workspace_id, launch_id) REFERENCES launches(workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX launch_milestones_launch_idx ON launch_milestones(launch_id, due_at);

-- Personal data: e-mail addresses given with explicit consent. No IP addresses are stored.
CREATE TABLE launch_signups (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id   uuid NOT NULL,
  launch_id      uuid NOT NULL,
  email          text NOT NULL CHECK (email = lower(email) AND length(email) <= 254),
  name           text CHECK (length(name) <= 80),
  wants_beta     boolean NOT NULL DEFAULT false,
  beta_note      text CHECK (length(beta_note) <= 300),
  source         text CHECK (length(source) <= 40),
  referral_code  text NOT NULL UNIQUE,
  referred_by    uuid REFERENCES launch_signups(id) ON DELETE SET NULL,
  consent_text   text NOT NULL,
  removal_hash   text NOT NULL UNIQUE,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (launch_id, email),
  FOREIGN KEY (workspace_id, launch_id) REFERENCES launches(workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX launch_signups_launch_idx ON launch_signups(launch_id, created_at);
