-- What the redesigned growth screens keep: goals of campaigns, monthly budgets and made ads.
-- To undo: DROP TABLE ad_creatives, ad_months, growth_goals;
CREATE TABLE growth_goals (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  ad_id        uuid UNIQUE REFERENCES ad_campaigns(id) ON DELETE CASCADE,
  campaign_id  uuid UNIQUE REFERENCES campaigns(id) ON DELETE CASCADE,
  measure      text NOT NULL CHECK (measure IN ('reach','clicks','leads','sales','posts')),
  target       int NOT NULL CHECK (target BETWEEN 1 AND 100000000),
  created_at   timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(ad_id, campaign_id) = 1)
);
CREATE INDEX growth_goals_ws ON growth_goals(workspace_id);
-- The owner's split of one month's advertising money. It is a plan: nothing is ever spent because of it.
CREATE TABLE ad_months (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  month        date NOT NULL CHECK (extract(day FROM month) = 1),
  currency     text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  total        numeric(14,2) NOT NULL CHECK (total > 0),
  shares       jsonb NOT NULL,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, month)
);
CREATE TABLE ad_creatives (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  batch        uuid NOT NULL,                                 -- made together from one brief
  slot         smallint NOT NULL CHECK (slot BETWEEN 0 AND 5), -- the same words in another format keep their place
  product_id   uuid,
  format       text NOT NULL CHECK (format IN ('square','landscape','tall','portrait','vertical')),
  color        text NOT NULL CHECK (color ~ '^#[0-9a-fA-F]{6}$'),
  headline     text NOT NULL CHECK (length(headline) BETWEEN 1 AND 160),
  body         text NOT NULL DEFAULT '' CHECK (length(body) <= 2000),
  cta          text NOT NULL DEFAULT '' CHECK (length(cta) <= 40),
  look         jsonb NOT NULL,                                -- layout, the line under the headline, facts and the photo
  asset_id     uuid NOT NULL,
  saved        boolean NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (batch, slot, format),
  FOREIGN KEY (workspace_id, asset_id) REFERENCES assets(workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX ad_creatives_ws ON ad_creatives(workspace_id, created_at DESC);
