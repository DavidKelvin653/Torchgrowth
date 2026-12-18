-- Specialist agents S1: unified customer intelligence (contacts, consent, suppression, interactions, deals, segments).
-- Agent names are validated by the application (native specialists and custom agents); the database keeps a format rule.
ALTER TABLE agent_settings DROP CONSTRAINT IF EXISTS agent_settings_agent_check;
ALTER TABLE agent_settings ADD CONSTRAINT agent_settings_agent_format CHECK (agent ~ '^[a-z][a-z0-9_:-]{1,60}$');
ALTER TABLE conversations DROP CONSTRAINT IF EXISTS conversations_agent_check;
ALTER TABLE conversations ADD CONSTRAINT conversations_agent_format CHECK (agent IS NULL OR agent ~ '^[a-z][a-z0-9_:-]{1,60}$');

CREATE TABLE contacts (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  email        text CHECK (email = lower(email) AND length(email) <= 254),
  phone        text CHECK (phone ~ '^\+[1-9][0-9]{6,14}$'),
  name         text CHECK (length(name) <= 120),
  company      text CHECK (length(company) <= 120),
  source       text NOT NULL CHECK (source IN ('owner','import','signup','webhook','whatsapp','order')),
  lifecycle    text NOT NULL DEFAULT 'lead' CHECK (lifecycle IN ('subscriber','lead','customer','churned')),
  score        int NOT NULL DEFAULT 0,
  tags         text[] NOT NULL DEFAULT '{}',
  notes        text CHECK (length(notes) <= 4000),
  last_activity_at timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id),
  CHECK (email IS NOT NULL OR phone IS NOT NULL)
);
CREATE UNIQUE INDEX contacts_email_uq ON contacts(workspace_id, email) WHERE email IS NOT NULL;
CREATE UNIQUE INDEX contacts_phone_uq ON contacts(workspace_id, phone) WHERE phone IS NOT NULL;

-- Consent is an append-only history; the latest row per (contact, channel, purpose) is the current state.
CREATE TABLE consents (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  contact_id   uuid NOT NULL,
  channel      text NOT NULL CHECK (channel IN ('email','whatsapp')),
  purpose      text NOT NULL CHECK (purpose IN ('marketing','service')),
  status       text NOT NULL CHECK (status IN ('granted','withdrawn')),
  source       text NOT NULL,
  evidence     text NOT NULL CHECK (length(evidence) BETWEEN 5 AND 1000),
  recorded_by  text NOT NULL,
  recorded_at  timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, contact_id) REFERENCES contacts(workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX consents_contact_idx ON consents(contact_id, channel, purpose, recorded_at DESC);

-- Suppression survives contact deletion: an unsubscribed or bounced address is never messaged again by this brand.
CREATE TABLE suppressions (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  channel      text NOT NULL CHECK (channel IN ('email','whatsapp')),
  address      text NOT NULL,
  reason       text NOT NULL CHECK (reason IN ('unsubscribed','bounced','complaint','manual','stop')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, channel, address)
);

CREATE TABLE interactions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  contact_id   uuid NOT NULL,
  kind         text NOT NULL,
  summary      text NOT NULL CHECK (length(summary) <= 500),
  ref_type     text,
  ref_id       text,
  data         jsonb NOT NULL DEFAULT '{}',
  occurred_at  timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, contact_id) REFERENCES contacts(workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX interactions_contact_idx ON interactions(contact_id, occurred_at DESC);
CREATE INDEX interactions_ws_idx ON interactions(workspace_id, occurred_at DESC);

CREATE TABLE deals (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id   uuid NOT NULL,
  contact_id     uuid NOT NULL,
  title          text NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
  value          numeric(14,2) CHECK (value >= 0),
  currency       text CHECK (currency ~ '^[A-Z]{3}$'),
  stage          text NOT NULL DEFAULT 'new' CHECK (stage IN ('new','qualified','proposal','negotiation','won','lost')),
  expected_close date,
  lost_reason    text,
  created_by     text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  closed_at      timestamptz,
  FOREIGN KEY (workspace_id, contact_id) REFERENCES contacts(workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX deals_ws_idx ON deals(workspace_id, stage);

CREATE TABLE segments (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name         text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  rules        jsonb NOT NULL,
  created_by   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id),
  UNIQUE (workspace_id, name)
);
