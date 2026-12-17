-- Read-only ad reporting connections (Google Ads; Meta later) and API-synced ad results.
ALTER TABLE social_connections DROP CONSTRAINT social_connections_provider_check;
ALTER TABLE social_connections ADD CONSTRAINT social_connections_provider_check CHECK (provider IN ('linkedin','youtube','instagram','google_ads','meta_ads','mock'));
ALTER TABLE ad_budget_plans ADD COLUMN google_ads_campaign_id text CHECK (google_ads_campaign_id ~ '^\d{1,20}$');
CREATE UNIQUE INDEX ad_results_synced_uq ON ad_results(plan_id, period_start, source) WHERE source <> 'owner_entered';
