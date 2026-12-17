-- MVP 2: Torch tracking bots, conversions, competitors, trends and daily growth reports.

CREATE TABLE bots (
  workspace_id         uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  bot                  text NOT NULL CHECK (bot IN ('performance','trends','competitor','conversion','advertising','github','opportunity','feedback','strategy','guardian')),
  enabled              boolean NOT NULL DEFAULT false,
  interval_minutes     int NOT NULL CHECK (interval_minutes BETWEEN 5 AND 10080),
  daily_run_limit      int NOT NULL DEFAULT 48 CHECK (daily_run_limit BETWEEN 1 AND 288),
  config               jsonb NOT NULL DEFAULT '{}'::jsonb,
  state                jsonb NOT NULL DEFAULT '{}'::jsonb,
  next_run_at          timestamptz,
  last_run_at          timestamptz,
  last_status          text,
  last_summary         text,
  consecutive_failures int NOT NULL DEFAULT 0,
  backoff_until        timestamptz,
  updated_at           timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, bot)
);

CREATE TABLE bot_runs (
  id           bigserial PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  bot          text NOT NULL,
  started_at   timestamptz NOT NULL DEFAULT now(),
  finished_at  timestamptz,
  status       text NOT NULL CHECK (status IN ('running','ok','skipped','error')),
  summary      text,
  findings     int NOT NULL DEFAULT 0,
  units_used   int NOT NULL DEFAULT 0,
  error        text
);
CREATE INDEX bot_runs_idx ON bot_runs(workspace_id, bot, started_at DESC);

CREATE TABLE bot_findings (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  bot          text NOT NULL,
  kind         text NOT NULL,
  severity     text NOT NULL CHECK (severity IN ('info','opportunity','warning','danger')),
  title        text NOT NULL,
  detail       text NOT NULL DEFAULT '',
  data         jsonb NOT NULL DEFAULT '{}'::jsonb,
  dedupe_key   text NOT NULL,
  status       text NOT NULL DEFAULT 'open' CHECK (status IN ('open','dismissed','done')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, dedupe_key)
);
CREATE INDEX bot_findings_open_idx ON bot_findings(workspace_id, status, created_at DESC);

-- First-party conversion tracking: Torch short links (no IP addresses stored) and recorded conversions.
CREATE TABLE tracked_links (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  code            text NOT NULL UNIQUE CHECK (code ~ '^[A-Za-z0-9_-]{6,20}$'),
  destination_url text NOT NULL,
  label           text NOT NULL DEFAULT '',
  product_id      uuid,
  post_id         uuid,
  platform        text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id)
);
CREATE TABLE link_clicks (
  id            bigserial PRIMARY KEY,
  link_id       uuid NOT NULL REFERENCES tracked_links(id) ON DELETE CASCADE,
  clicked_at    timestamptz NOT NULL DEFAULT now(),
  referrer_host text,
  device        text CHECK (device IN ('mobile','desktop','bot','unknown'))
);
CREATE INDEX link_clicks_idx ON link_clicks(link_id, clicked_at);
CREATE TABLE conversions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  link_id      uuid,
  product_id   uuid,
  occurred_at  timestamptz NOT NULL,
  revenue      numeric(14,2) CHECK (revenue >= 0),
  currency     text CHECK (currency ~ '^[A-Z]{3}$'),
  source       text NOT NULL CHECK (source IN ('owner_entered','webhook')),
  external_ref text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, external_ref),
  FOREIGN KEY (workspace_id, link_id) REFERENCES tracked_links(workspace_id, id) ON DELETE SET NULL (link_id)
);

-- Public competitor channels (only where an official API exposes public data: YouTube).
CREATE TABLE competitors (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  platform     text NOT NULL CHECK (platform IN ('youtube')),
  external_id  text NOT NULL,
  label        text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, platform, external_id)
);
CREATE TABLE competitor_snapshots (
  id            bigserial PRIMARY KEY,
  competitor_id uuid NOT NULL REFERENCES competitors(id) ON DELETE CASCADE,
  captured_at   timestamptz NOT NULL DEFAULT now(),
  subscribers   bigint,
  videos        bigint,
  views         bigint,
  recent        jsonb NOT NULL DEFAULT '[]'::jsonb
);

CREATE TABLE trend_topics (
  id           bigserial PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  captured_at  timestamptz NOT NULL DEFAULT now(),
  source       text NOT NULL,
  topic        text NOT NULL,
  score        numeric NOT NULL,
  examples     jsonb NOT NULL DEFAULT '[]'::jsonb
);
CREATE INDEX trend_topics_idx ON trend_topics(workspace_id, captured_at DESC);

CREATE TABLE growth_reports (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  report_date  date NOT NULL,
  data         jsonb NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, report_date)
);

-- Ad results can come from an ad platform's reporting API (read-only) as well as owner entry.
ALTER TABLE ad_results ADD COLUMN source text NOT NULL DEFAULT 'owner_entered' CHECK (source IN ('owner_entered','google_ads_api','meta_api'));
ALTER TABLE ad_results ADD COLUMN revenue numeric(14,2) CHECK (revenue >= 0);
