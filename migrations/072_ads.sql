-- Ads manager: campaigns with a fixed total, a yes for one exact version, and what each ad brought.
-- To undo: DROP TABLE ad_engine, ad_log, ad_days, ad_objects, ad_items, ad_campaigns, ad_audiences;
-- Lets Torch prepare drafts by itself. It never approves or starts one.
CREATE TABLE ad_engine (
  workspace_id uuid PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  total        numeric(14,2) NOT NULL CHECK (total > 0),
  currency     text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  days         int NOT NULL CHECK (days BETWEEN 1 AND 30),
  looked_at    timestamptz
);
CREATE TABLE ad_audiences (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name         text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  data         jsonb NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, name)
);
CREATE TABLE ad_campaigns (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name          text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  channel       text NOT NULL CHECK (channel IN ('meta','manual','practice')),
  platform      text NOT NULL CHECK (length(platform) BETWEEN 1 AND 60),
  goal          text NOT NULL CHECK (goal IN ('messages','visits','reach','post')),
  product_id    uuid,
  connection_id uuid,                                        -- the advertising account
  page_id       uuid,                                        -- the Facebook Page connection that the ads speak for
  currency      text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  total         numeric(14,2) NOT NULL CHECK (total > 0),    -- everything it may ever spend
  starts_on     date NOT NULL,
  ends_on       date NOT NULL,
  url           text CHECK (length(url) <= 1000),
  link_id       uuid,
  audiences     jsonb NOT NULL,
  special       text NOT NULL DEFAULT 'unknown' CHECK (special IN ('unknown','none','HOUSING','EMPLOYMENT','FINANCIAL_PRODUCTS_SERVICES','refused')),
  guards        jsonb NOT NULL,
  state         text NOT NULL DEFAULT 'draft' CHECK (state IN ('draft','ready','launching','running','paused','ended','failed')),
  approved_hash text,
  approved_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  approved_at   timestamptz,
  external_id   text,
  attempt       int NOT NULL DEFAULT 1,
  working_until timestamptz,
  stop_pending  boolean NOT NULL DEFAULT false,              -- a pause that the platform has not confirmed yet
  problem       text CHECK (length(problem) <= 600),
  synced_at     timestamptz,
  created_by    uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_on >= starts_on AND ends_on - starts_on <= 90),
  CHECK (state NOT IN ('ready','launching','running','paused') OR approved_hash IS NOT NULL),
  UNIQUE (workspace_id, id),
  FOREIGN KEY (workspace_id, product_id) REFERENCES products(workspace_id, id) ON DELETE SET NULL (product_id),
  FOREIGN KEY (workspace_id, connection_id) REFERENCES social_connections(workspace_id, id) ON DELETE SET NULL (connection_id),
  FOREIGN KEY (workspace_id, page_id) REFERENCES social_connections(workspace_id, id) ON DELETE SET NULL (page_id),
  FOREIGN KEY (workspace_id, link_id) REFERENCES tracked_links(workspace_id, id) ON DELETE SET NULL (link_id)
);
CREATE INDEX ad_campaigns_open ON ad_campaigns(state) WHERE state IN ('launching','running') OR stop_pending;
CREATE TABLE ad_items (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  campaign_id  uuid NOT NULL,
  label        text NOT NULL CHECK (length(label) BETWEEN 1 AND 3),
  headline     text NOT NULL DEFAULT '' CHECK (length(headline) <= 120),
  body         text NOT NULL DEFAULT '' CHECK (length(body) <= 2000),
  asset_id     uuid,
  post_ref     text CHECK (post_ref ~ '^\d+_\d+$'),          -- a published Facebook post
  on_air       boolean NOT NULL DEFAULT true,
  off_why      text,
  review       text,
  review_why   text CHECK (length(review_why) <= 600),
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (campaign_id, label), UNIQUE (workspace_id, id),
  FOREIGN KEY (workspace_id, campaign_id) REFERENCES ad_campaigns(workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, asset_id) REFERENCES assets(workspace_id, id) ON DELETE SET NULL (asset_id)
);
-- Each thing made at the platform. The row stands before the request, so a cut-off request is looked up and never blindly repeated.
CREATE TABLE ad_objects (
  workspace_id uuid NOT NULL,
  campaign_id  uuid NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('campaign','image','creative','adset','ad')),
  key          text NOT NULL,
  external_id  text,
  sent_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (campaign_id, kind, key),
  FOREIGN KEY (workspace_id, campaign_id) REFERENCES ad_campaigns(workspace_id, id) ON DELETE CASCADE
);
CREATE TABLE ad_days (
  workspace_id uuid NOT NULL,
  campaign_id  uuid NOT NULL,
  item_id      uuid,
  audience     text NOT NULL DEFAULT '',
  day          date NOT NULL,
  spend        numeric(14,2) NOT NULL CHECK (spend >= 0),
  impressions  int CHECK (impressions >= 0),
  reach        int CHECK (reach >= 0),
  clicks       int CHECK (clicks >= 0),
  results      int CHECK (results >= 0),
  source       text NOT NULL CHECK (source IN ('meta','typed','practice')),
  UNIQUE NULLS NOT DISTINCT (campaign_id, item_id, audience, day),
  FOREIGN KEY (workspace_id, campaign_id) REFERENCES ad_campaigns(workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, item_id) REFERENCES ad_items(workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX ad_days_ws ON ad_days(workspace_id, day);
CREATE TABLE ad_log (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workspace_id uuid NOT NULL,
  campaign_id  uuid NOT NULL,
  who          text NOT NULL,
  what         text NOT NULL CHECK (length(what) <= 400),
  created_at   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, campaign_id) REFERENCES ad_campaigns(workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX ad_log_list ON ad_log(campaign_id, id DESC);
