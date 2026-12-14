-- Torch Growth initial schema.
-- All instants are timestamptz (UTC). Recurrence uses IANA timezone strings.
-- Workspace-scoped tables carry workspace_id and use composite FKs so that a
-- row can never reference an entity that belongs to another workspace.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  role          text NOT NULL DEFAULT 'owner' CHECK (role IN ('owner')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  disabled_at   timestamptz
);

CREATE TABLE sessions (
  id_hash      text PRIMARY KEY,               -- sha256(session token); token itself never stored
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf_token   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL
);
CREATE INDEX sessions_user_idx ON sessions(user_id);

CREATE TABLE rate_limits (
  key          text PRIMARY KEY,
  count        int NOT NULL,
  window_start timestamptz NOT NULL
);

CREATE TABLE workspaces (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id       uuid NOT NULL REFERENCES users(id),
  name           text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  timezone       text NOT NULL DEFAULT 'Africa/Lagos',
  brand_settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  daily_post_cap int NOT NULL DEFAULT 2 CHECK (daily_post_cap BETWEEN 1 AND 10),
  status         text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','ARCHIVED')),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE workspace_members (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role         text NOT NULL DEFAULT 'owner' CHECK (role IN ('owner')),
  PRIMARY KEY (workspace_id, user_id)
);

CREATE TABLE oauth_states (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  state_hash   text NOT NULL UNIQUE,
  nonce        text NOT NULL,
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  provider     text NOT NULL,
  redirect_uri text NOT NULL,
  purpose      text NOT NULL CHECK (purpose IN ('connect','reconnect')),
  reconnect_connection_id uuid,
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  consumed_at  timestamptz
);

CREATE TABLE social_connections (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id        uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  provider            text NOT NULL CHECK (provider IN ('linkedin','mock')),
  external_account_id text NOT NULL,           -- OIDC "sub" for LinkedIn
  author_urn          text NOT NULL,           -- derived author identifier used for posting
  display_name        text,
  avatar_url          text,
  status              text NOT NULL CHECK (status IN
                        ('PENDING_CONFIRMATION','ACTIVE','REAUTH_REQUIRED','ACCOUNT_MISMATCH','DISCONNECTED')),
  scopes              text[] NOT NULL DEFAULT '{}',
  token_ciphertext    text,
  refresh_ciphertext  text,
  token_key_version   int,
  token_expires_at    timestamptz,
  refresh_expires_at  timestamptz,
  pending_external_account_id text,            -- set when a reconnect returned a different account
  pending_display_name text,
  confirmed_at        timestamptz,
  last_checked_at     timestamptz,
  status_reason       text,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id),
  UNIQUE (workspace_id, provider, external_account_id)
);

CREATE TABLE products (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id         uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name                 text NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  kind                 text NOT NULL DEFAULT 'book' CHECK (kind IN ('book','course','service','other')),
  approved_description text NOT NULL DEFAULT '',
  approved_facts       text[] NOT NULL DEFAULT '{}',
  purchase_url         text,
  url_confirmed_at     timestamptz,
  price                numeric(14,2),
  currency             text,
  cover_asset_id       uuid,
  status               text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','ARCHIVED')),
  facts_version        int NOT NULL DEFAULT 1,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id)
);

CREATE TABLE assets (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id      uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  kind              text NOT NULL CHECK (kind IN ('image','video','rendered_image','rendered_video')),
  storage_key       text NOT NULL UNIQUE,
  original_name     text,
  sha256            text NOT NULL,
  mime              text NOT NULL,
  width             int,
  height            int,
  duration_ms       int,
  byte_size         bigint NOT NULL,
  validation_status text NOT NULL CHECK (validation_status IN ('PENDING','VALID','INVALID','PROCESSING')),
  validation_error  text,
  rights_confirmed  boolean NOT NULL DEFAULT false,
  template_id       text,
  template_version  int,
  source_asset_id   uuid,
  created_at        timestamptz NOT NULL DEFAULT now(),
  deleted_at        timestamptz,
  UNIQUE (workspace_id, id)
);

ALTER TABLE products
  ADD CONSTRAINT products_cover_fk FOREIGN KEY (workspace_id, cover_asset_id)
  REFERENCES assets(workspace_id, id);

CREATE TABLE campaigns (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id          uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  connection_id         uuid NOT NULL,
  name                  text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  goal                  text NOT NULL DEFAULT '',
  product_ids           uuid[] NOT NULL DEFAULT '{}',
  weekdays              int[] NOT NULL,          -- ISO weekday 1=Mon..7=Sun
  local_time            text NOT NULL CHECK (local_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  timezone              text NOT NULL,
  starts_on             date NOT NULL,
  ends_on               date,
  approval_mode         text NOT NULL DEFAULT 'MANUAL' CHECK (approval_mode IN ('MANUAL','AUTO')),
  content_types         text[] NOT NULL DEFAULT '{text,image}',
  angle_rotation        text[] NOT NULL DEFAULT '{book-feature,educational-insight,practical-tip,product-benefit,problem-solution,factual-offer,professional-cta}',
  rotation_index        int NOT NULL DEFAULT 0,
  max_daily_posts       int NOT NULL DEFAULT 1 CHECK (max_daily_posts BETWEEN 1 AND 3),
  status                text NOT NULL DEFAULT 'DRAFT' CHECK (status IN
                          ('DRAFT','ACTIVE','PAUSED','STOPPED','NEEDS_REAUTHORIZATION')),
  policy_version        int NOT NULL DEFAULT 1,
  authorized_policy_version int,
  authorized_at         timestamptz,
  authorized_by         uuid REFERENCES users(id),
  policy_fingerprint    text,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id),
  FOREIGN KEY (workspace_id, connection_id) REFERENCES social_connections(workspace_id, id)
);

CREATE TABLE posts (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id         uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  connection_id        uuid NOT NULL,
  product_id           uuid,
  campaign_id          uuid,
  latest_revision_id   uuid,
  approved_revision_id uuid,
  status               text NOT NULL CHECK (status IN (
                         'DRAFT','AWAITING_APPROVAL','APPROVED','SCHEDULED','QUEUED','RENDERING','MEDIA_READY',
                         'SENDING','PROVIDER_ACCEPTED','VERIFIED','RETRY_WAIT','REAUTH_REQUIRED','BLOCKED',
                         'FAILED','NEEDS_RECONCILIATION','CANCELLED','MISSED')),
  status_reason        text,
  scheduled_at         timestamptz,
  retry_count          int NOT NULL DEFAULT 0,
  created_by           uuid REFERENCES users(id),
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id),
  FOREIGN KEY (workspace_id, connection_id) REFERENCES social_connections(workspace_id, id),
  FOREIGN KEY (workspace_id, product_id) REFERENCES products(workspace_id, id),
  FOREIGN KEY (workspace_id, campaign_id) REFERENCES campaigns(workspace_id, id)
);
CREATE INDEX posts_status_sched_idx ON posts(status, scheduled_at);
CREATE INDEX posts_ws_idx ON posts(workspace_id, created_at DESC);

CREATE TABLE post_revisions (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id          uuid NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  workspace_id     uuid NOT NULL,
  revision_no      int NOT NULL,
  caption          text NOT NULL,
  hashtags         text[] NOT NULL DEFAULT '{}',
  media_asset_id   uuid,
  destination_url  text,
  author_connection_id uuid NOT NULL,
  author_urn       text NOT NULL,
  content_hash     text NOT NULL,
  source           text NOT NULL CHECK (source IN ('manual','template','ai')),
  generator        jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by       uuid REFERENCES users(id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  approved_at      timestamptz,
  approved_by      text,                       -- 'user:<uuid>' or 'policy:<campaign>:v<n>'
  UNIQUE (post_id, revision_no),
  UNIQUE (workspace_id, id),
  FOREIGN KEY (workspace_id, media_asset_id) REFERENCES assets(workspace_id, id)
);

ALTER TABLE posts ADD CONSTRAINT posts_latest_rev_fk FOREIGN KEY (workspace_id, latest_revision_id)
  REFERENCES post_revisions(workspace_id, id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE posts ADD CONSTRAINT posts_approved_rev_fk FOREIGN KEY (workspace_id, approved_revision_id)
  REFERENCES post_revisions(workspace_id, id) DEFERRABLE INITIALLY DEFERRED;

-- Approved revisions are immutable.
CREATE FUNCTION forbid_approved_revision_change() RETURNS trigger AS $$
BEGIN
  IF OLD.approved_at IS NOT NULL THEN
    RAISE EXCEPTION 'post_revision % is approved and immutable', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.approved_at IS NOT NULL AND (
       NEW.caption IS DISTINCT FROM OLD.caption OR NEW.hashtags IS DISTINCT FROM OLD.hashtags OR
       NEW.media_asset_id IS DISTINCT FROM OLD.media_asset_id OR NEW.destination_url IS DISTINCT FROM OLD.destination_url OR
       NEW.author_urn IS DISTINCT FROM OLD.author_urn OR NEW.content_hash IS DISTINCT FROM OLD.content_hash) THEN
    RAISE EXCEPTION 'cannot change content while approving' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER post_revisions_immutable BEFORE UPDATE ON post_revisions
  FOR EACH ROW EXECUTE FUNCTION forbid_approved_revision_change();

CREATE TABLE post_transitions (
  id         bigserial PRIMARY KEY,
  post_id    uuid NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  from_state text,
  to_state   text NOT NULL,
  reason     text,
  actor      text NOT NULL,
  at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX post_transitions_post_idx ON post_transitions(post_id, at);

CREATE TABLE occurrences (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id        uuid NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  workspace_id       uuid NOT NULL,
  intended_local_date date NOT NULL,
  local_slot         text NOT NULL,
  scheduled_at       timestamptz NOT NULL,
  post_id            uuid UNIQUE,
  state              text NOT NULL CHECK (state IN ('PLANNED','PREPARING','AWAITING_APPROVAL','SCHEDULED','DONE','MISSED','SKIPPED','CANCELLED','FAILED')),
  reason             text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (campaign_id, intended_local_date, local_slot),
  FOREIGN KEY (workspace_id, post_id) REFERENCES posts(workspace_id, id)
);
CREATE INDEX occurrences_due_idx ON occurrences(state, scheduled_at);

CREATE TABLE provider_media (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id       uuid NOT NULL,
  asset_id           uuid NOT NULL,
  connection_id      uuid NOT NULL,
  provider_media_urn text NOT NULL,
  status             text NOT NULL CHECK (status IN ('UPLOADING','PROCESSING','AVAILABLE','FAILED')),
  detail             text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (asset_id, connection_id),
  FOREIGN KEY (workspace_id, asset_id) REFERENCES assets(workspace_id, id),
  FOREIGN KEY (workspace_id, connection_id) REFERENCES social_connections(workspace_id, id)
);

CREATE TABLE publish_attempts (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id              uuid NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  workspace_id         uuid NOT NULL,
  revision_id          uuid NOT NULL,
  attempt_no           int NOT NULL,
  idempotency_key      text NOT NULL UNIQUE,
  provider_correlation text,
  state                text NOT NULL CHECK (state IN ('SENDING','ACCEPTED','REJECTED','UNKNOWN','RETRYABLE')),
  http_status          int,
  error_code           text,
  redacted_error       text,
  started_at           timestamptz NOT NULL DEFAULT now(),
  completed_at         timestamptz,
  UNIQUE (post_id, attempt_no)
);
-- At most one in-flight send per post at any time.
CREATE UNIQUE INDEX publish_attempts_one_inflight ON publish_attempts(post_id) WHERE state = 'SENDING';

CREATE TABLE publications (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id        uuid NOT NULL,
  post_id             uuid NOT NULL UNIQUE,
  connection_id       uuid NOT NULL,
  revision_id         uuid NOT NULL,
  provider            text NOT NULL,
  author_urn          text NOT NULL,
  provider_post_id    text NOT NULL,
  permalink           text,
  accepted_at         timestamptz NOT NULL,
  evidence_level      text NOT NULL CHECK (evidence_level IN ('PROVIDER_ACCEPTED','READBACK_VERIFIED','OWNER_VERIFIED')),
  readback_verified_at timestamptz,
  owner_verified_at   timestamptz,
  is_mock             boolean NOT NULL DEFAULT false,
  created_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, author_urn, provider_post_id),
  FOREIGN KEY (workspace_id, post_id) REFERENCES posts(workspace_id, id),
  FOREIGN KEY (workspace_id, connection_id) REFERENCES social_connections(workspace_id, id),
  FOREIGN KEY (workspace_id, revision_id) REFERENCES post_revisions(workspace_id, id)
);

CREATE TABLE audit_events (
  id           bigserial PRIMARY KEY,
  workspace_id uuid,
  actor        text NOT NULL,
  action       text NOT NULL,
  entity_type  text,
  entity_id    text,
  metadata     jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_ws_idx ON audit_events(workspace_id, created_at DESC);

CREATE TABLE notifications (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid REFERENCES workspaces(id) ON DELETE CASCADE,
  severity     text NOT NULL CHECK (severity IN ('info','success','warning','danger')),
  kind         text NOT NULL,
  message      text NOT NULL,
  entity_type  text,
  entity_id    text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  read_at      timestamptz
);
CREATE INDEX notifications_ws_idx ON notifications(workspace_id, created_at DESC);

CREATE TABLE worker_heartbeats (
  worker_id    text PRIMARY KEY,
  started_at   timestamptz NOT NULL,
  last_seen_at timestamptz NOT NULL,
  version      text NOT NULL,
  health       jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE usage_ledger (
  id           bigserial PRIMARY KEY,
  workspace_id uuid REFERENCES workspaces(id) ON DELETE CASCADE,
  provider     text NOT NULL,
  purpose      text NOT NULL,
  units        numeric NOT NULL,
  unit_name    text NOT NULL,
  estimated_cost numeric,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE system_settings (
  key        text PRIMARY KEY,
  value      jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO system_settings(key, value) VALUES ('global_stop', '{"stopped": false}');
