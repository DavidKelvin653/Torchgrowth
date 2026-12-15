-- Phase 2: real performance metrics, learning optimizer, budget planner, document/audio assets, ops hardening.

-- Post performance metrics. Only real sources: the provider's analytics API (when the scope is granted)
-- or figures the owner copies from the platform's own analytics. Never estimated or synthetic.
CREATE TABLE post_metrics (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  post_id         uuid NOT NULL,
  source          text NOT NULL CHECK (source IN ('provider_api','owner_entered')),
  bucket          text CHECK (bucket IN ('1h','24h','72h','7d')),  -- provider snapshots; NULL for owner entries
  captured_at     timestamptz NOT NULL DEFAULT now(),
  impressions     int CHECK (impressions >= 0),
  members_reached int CHECK (members_reached >= 0),
  reactions       int CHECK (reactions >= 0),
  comments        int CHECK (comments >= 0),
  reshares        int CHECK (reshares >= 0),
  clicks          int CHECK (clicks >= 0),
  entered_by      uuid REFERENCES users(id),
  FOREIGN KEY (workspace_id, post_id) REFERENCES posts(workspace_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX post_metrics_bucket_uq ON post_metrics(post_id, bucket) WHERE bucket IS NOT NULL;
CREATE INDEX post_metrics_post_idx ON post_metrics(post_id, captured_at DESC);

-- Campaign optimization: 'learn' = Thompson-sampling over approved content angles; 'rotate' = fixed order.
ALTER TABLE campaigns ADD COLUMN optimization_mode text NOT NULL DEFAULT 'learn' CHECK (optimization_mode IN ('learn','rotate'));

-- Generated documents (LinkedIn PDF carousels) and owner-supplied licensed audio for template videos.
ALTER TABLE assets DROP CONSTRAINT assets_kind_check;
ALTER TABLE assets ADD CONSTRAINT assets_kind_check CHECK (kind IN ('image','video','rendered_image','rendered_video','rendered_document','audio'));

-- Connection health probe results.
ALTER TABLE social_connections ADD COLUMN last_check_ok boolean;
ALTER TABLE social_connections ADD COLUMN last_check_detail text;

-- Idempotent notifications (e.g. one token-expiry warning per threshold).
ALTER TABLE notifications ADD COLUMN dedupe_key text;
CREATE UNIQUE INDEX notifications_dedupe_uq ON notifications(dedupe_key) WHERE dedupe_key IS NOT NULL;

-- Ad budget intelligence. Torch Growth never holds or charges ad money: the owner pays each ad platform directly.
CREATE TABLE ad_budget_plans (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id     uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name             text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  platform         text NOT NULL,
  objective        text NOT NULL CHECK (objective IN ('clicks','conversions','reach')),
  currency         text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  total_budget     numeric(14,2) NOT NULL CHECK (total_budget > 0),
  starts_on        date NOT NULL,
  ends_on          date NOT NULL CHECK (ends_on >= starts_on),
  benchmark_cpc    numeric(12,4) CHECK (benchmark_cpc > 0),
  benchmark_cpm    numeric(12,4) CHECK (benchmark_cpm > 0),
  benchmark_cvr    numeric(7,4)  CHECK (benchmark_cvr > 0 AND benchmark_cvr <= 100),
  product_price    numeric(14,2) CHECK (product_price > 0),
  gross_margin_pct numeric(5,2)  CHECK (gross_margin_pct > 0 AND gross_margin_pct <= 100),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id)
);

-- Actual results the owner copies from their ad platform (real spend, never estimated).
CREATE TABLE ad_results (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  plan_id      uuid NOT NULL,
  period_start date NOT NULL,
  period_end   date NOT NULL CHECK (period_end >= period_start),
  spend        numeric(14,2) NOT NULL CHECK (spend >= 0),
  impressions  int CHECK (impressions >= 0),
  clicks       int CHECK (clicks >= 0),
  conversions  int CHECK (conversions >= 0),
  entered_by   uuid REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, plan_id) REFERENCES ad_budget_plans(workspace_id, id) ON DELETE CASCADE
);
