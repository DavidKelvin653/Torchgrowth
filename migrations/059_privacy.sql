-- Privacy notices and clean-up rules.
CREATE TABLE privacy_settings (
  workspace_id  uuid PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  -- Clean-up. Off until the owner of the business switches it on. NULL keeps that kind for ever.
  clean_on      boolean NOT NULL DEFAULT false,
  files_months  int CHECK (files_months BETWEEN 3 AND 120),
  chats_months  int CHECK (chats_months BETWEEN 6 AND 120),
  people_months int CHECK (people_months BETWEEN 12 AND 120),
  starts_at     timestamptz, -- nothing is removed before this moment
  set_by        uuid REFERENCES users(id) ON DELETE SET NULL,
  last_run_at   timestamptz,
  removed       jsonb NOT NULL DEFAULT '{}',
  updated_at    timestamptz NOT NULL DEFAULT now()
);
-- Every published text stays, because people may ask which one they saw. workspace_id NULL: the notice of Torch itself.
CREATE TABLE privacy_notices (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  uuid REFERENCES workspaces(id) ON DELETE CASCADE,
  contact       text NOT NULL CHECK (length(contact) BETWEEN 5 AND 200),
  body          text NOT NULL CHECK (length(body) BETWEEN 200 AND 20000),
  read_by       text CHECK (length(read_by) BETWEEN 3 AND 160), -- the adviser who read it
  published_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  published_at  timestamptz NOT NULL DEFAULT now(),
  withdrawn_at  timestamptz
);
CREATE INDEX privacy_notices_latest ON privacy_notices(workspace_id, published_at DESC);
ALTER TABLE inbox_messages DROP CONSTRAINT inbox_messages_media_state_check;
ALTER TABLE inbox_messages ADD CONSTRAINT inbox_messages_media_state_check CHECK (media_state IN ('waiting','ready','failed','cleaned'));
