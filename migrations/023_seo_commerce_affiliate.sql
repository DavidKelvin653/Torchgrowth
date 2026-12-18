-- Specialists S3: SEO (owned sites, audits, Search Console imports, tasks), Commerce (orders, promotions, carts), Affiliate (programme, partners, commissions).
CREATE TABLE seo_sites (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  base_url     text NOT NULL,
  confirmed_owner boolean NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, base_url), UNIQUE (workspace_id, id)
);
CREATE TABLE seo_audits (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  site_id      uuid NOT NULL,
  url          text NOT NULL,
  score        int NOT NULL,
  checks       jsonb NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, site_id) REFERENCES seo_sites(workspace_id, id) ON DELETE CASCADE
);
CREATE TABLE seo_keywords (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  keyword      text NOT NULL CHECK (length(keyword) BETWEEN 1 AND 120),
  tracked      boolean NOT NULL DEFAULT false,
  UNIQUE (workspace_id, keyword), UNIQUE (workspace_id, id)
);
CREATE TABLE seo_keyword_snapshots (
  keyword_id   uuid NOT NULL REFERENCES seo_keywords(id) ON DELETE CASCADE,
  period_end   date NOT NULL,
  clicks       int NOT NULL CHECK (clicks >= 0),
  impressions  int NOT NULL CHECK (impressions >= 0),
  ctr          numeric(6,4),
  position     numeric(6,2),
  source       text NOT NULL CHECK (source IN ('search_console_csv','owner_entered')),
  PRIMARY KEY (keyword_id, period_end)
);
CREATE TABLE seo_tasks (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  url          text,
  issue        text NOT NULL CHECK (length(issue) <= 300),
  recommendation text NOT NULL CHECK (length(recommendation) <= 1000),
  priority     text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high')),
  status       text NOT NULL DEFAULT 'open' CHECK (status IN ('open','done','dismissed')),
  created_by   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE commerce_orders (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  external_ref text NOT NULL,
  contact_id   uuid REFERENCES contacts(id) ON DELETE SET NULL,
  status       text NOT NULL CHECK (status IN ('paid','refunded','cancelled')),
  total        numeric(14,2) NOT NULL CHECK (total >= 0),
  currency     text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  items        jsonb NOT NULL DEFAULT '[]',
  promo_code   text,
  affiliate_code text,
  link_code    text,
  source       text NOT NULL CHECK (source IN ('webhook','owner_entered')),
  occurred_at  timestamptz NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, external_ref)
);
CREATE INDEX commerce_orders_ws ON commerce_orders(workspace_id, occurred_at DESC);
CREATE TABLE promotions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  code         text NOT NULL CHECK (code ~ '^[A-Z0-9_-]{3,30}$'),
  description  text NOT NULL CHECK (length(description) BETWEEN 3 AND 300),
  kind         text NOT NULL CHECK (kind IN ('percent','fixed','free_shipping')),
  value        numeric(10,2) NOT NULL DEFAULT 0 CHECK (value >= 0),
  currency     text CHECK (currency ~ '^[A-Z]{3}$'),
  starts_at    timestamptz NOT NULL,
  ends_at      timestamptz NOT NULL,
  status       text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','ended')),
  created_by   text NOT NULL,
  approved_by  uuid REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, code),
  CHECK (ends_at > starts_at)
);
CREATE TABLE carts (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  external_ref text NOT NULL,
  contact_id   uuid REFERENCES contacts(id) ON DELETE SET NULL,
  value        numeric(14,2) NOT NULL CHECK (value >= 0),
  currency     text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  checkout_url text,
  status       text NOT NULL DEFAULT 'abandoned' CHECK (status IN ('abandoned','recovered','expired')),
  abandoned_at timestamptz NOT NULL,
  recovered_at timestamptz,
  UNIQUE (workspace_id, external_ref)
);

CREATE TABLE affiliate_programs (
  workspace_id uuid PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  slug         text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{2,48}$'),
  terms        text NOT NULL CHECK (length(terms) BETWEEN 30 AND 5000),
  default_kind text NOT NULL DEFAULT 'percent' CHECK (default_kind IN ('percent','fixed')),
  default_rate numeric(10,2) NOT NULL CHECK (default_rate >= 0),
  currency     text CHECK (currency ~ '^[A-Z]{3}$'),
  cookie_days  int NOT NULL DEFAULT 30 CHECK (cookie_days BETWEEN 1 AND 365),
  published    boolean NOT NULL DEFAULT false,
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE affiliates (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name         text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  email        text NOT NULL CHECK (email = lower(email)),
  website      text,
  code         text NOT NULL CHECK (code ~ '^[A-Z0-9]{4,20}$'),
  kind         text NOT NULL CHECK (kind IN ('percent','fixed')),
  rate         numeric(10,2) NOT NULL CHECK (rate >= 0),
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','paused','rejected')),
  terms_accepted_at timestamptz NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, code), UNIQUE (workspace_id, email), UNIQUE (workspace_id, id)
);
ALTER TABLE tracked_links ADD COLUMN affiliate_id uuid REFERENCES affiliates(id) ON DELETE SET NULL;
CREATE TABLE commissions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  affiliate_id uuid NOT NULL,
  order_id     uuid REFERENCES commerce_orders(id) ON DELETE SET NULL,
  conversion_id uuid REFERENCES conversions(id) ON DELETE SET NULL,
  basis        text NOT NULL CHECK (basis IN ('affiliate_code','referral_link')),
  amount       numeric(14,2) NOT NULL CHECK (amount >= 0),
  currency     text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','paid','void')),
  note         text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (order_id), UNIQUE (conversion_id),
  FOREIGN KEY (workspace_id, affiliate_id) REFERENCES affiliates(workspace_id, id) ON DELETE CASCADE
);

ALTER TABLE message_sequences DROP CONSTRAINT IF EXISTS message_sequences_trigger_check;
ALTER TABLE message_sequences ADD CONSTRAINT message_sequences_trigger_check CHECK (trigger IN ('signup','tag_added','became_customer','inactive','cart_abandoned'));
