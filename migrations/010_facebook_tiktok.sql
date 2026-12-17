-- MVP 4 Phase A: Facebook Pages and TikTok connections; account selection after OAuth (e.g. several Pages).
ALTER TABLE social_connections DROP CONSTRAINT social_connections_provider_check;
ALTER TABLE social_connections ADD CONSTRAINT social_connections_provider_check CHECK (provider IN ('linkedin','youtube','instagram','facebook','tiktok','google_ads','meta_ads','mock'));

CREATE TABLE oauth_account_choices (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  workspace_id             uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  provider                 text NOT NULL,
  purpose                  text NOT NULL,
  reconnect_connection_id  uuid,
  -- Encrypted JSON array of candidate identities (includes their access tokens). Never returned to clients.
  choices_ciphertext       text NOT NULL,
  -- Display-only labels (name, picture) shown on the selection screen.
  labels                   jsonb NOT NULL,
  expires_at               timestamptz NOT NULL DEFAULT now() + interval '15 minutes',
  consumed_at              timestamptz,
  created_at               timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX oauth_account_choices_user ON oauth_account_choices(user_id, expires_at);
