-- MVP 2: shared multi-platform architecture (YouTube, Instagram), quotas and richer metrics.

ALTER TABLE social_connections DROP CONSTRAINT social_connections_provider_check;
ALTER TABLE social_connections ADD CONSTRAINT social_connections_provider_check CHECK (provider IN ('linkedin','youtube','instagram','mock'));
ALTER TABLE social_connections ADD COLUMN external_handle text;

-- PKCE verifier (encrypted) for providers that support it.
ALTER TABLE oauth_states ADD COLUMN code_verifier_ciphertext text;

-- Platform-specific content (YouTube title/description/tags/privacy, Instagram media type/carousel items...).
-- Part of the approved content: included in the content hash and locked after approval.
ALTER TABLE post_revisions ADD COLUMN platform_options jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE OR REPLACE FUNCTION forbid_approved_revision_change() RETURNS trigger AS $$
BEGIN
  IF OLD.approved_at IS NOT NULL THEN
    RAISE EXCEPTION 'post_revision % is approved and immutable', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.approved_at IS NOT NULL AND (
       NEW.caption IS DISTINCT FROM OLD.caption OR NEW.hashtags IS DISTINCT FROM OLD.hashtags OR
       NEW.media_asset_id IS DISTINCT FROM OLD.media_asset_id OR NEW.destination_url IS DISTINCT FROM OLD.destination_url OR
       NEW.author_urn IS DISTINCT FROM OLD.author_urn OR NEW.content_hash IS DISTINCT FROM OLD.content_hash OR
       NEW.platform_options IS DISTINCT FROM OLD.platform_options) THEN
    RAISE EXCEPTION 'cannot change content while approving' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

-- Per-connection daily API quota accounting (e.g. YouTube Data API units, Instagram publishing limit).
CREATE TABLE api_quota_usage (
  provider      text NOT NULL,
  connection_id uuid NOT NULL REFERENCES social_connections(id) ON DELETE CASCADE,
  day           date NOT NULL,
  units         int NOT NULL DEFAULT 0,
  PRIMARY KEY (provider, connection_id, day)
);

-- Richer real metrics across platforms (video views, saves, retention).
ALTER TABLE post_metrics ADD COLUMN views int CHECK (views >= 0);
ALTER TABLE post_metrics ADD COLUMN saves int CHECK (saves >= 0);
ALTER TABLE post_metrics ADD COLUMN avg_view_duration_s numeric(10,2);
ALTER TABLE post_metrics ADD COLUMN avg_view_pct numeric(6,2);
ALTER TABLE post_metrics ADD COLUMN watch_minutes numeric(14,2);

-- Vertical (Reels/Shorts) and portrait renders.
ALTER TABLE assets ADD COLUMN aspect text;
