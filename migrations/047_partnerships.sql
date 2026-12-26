-- Partnerships: what the business may say about itself, whom it works with, on which evidence and terms, and what was sent.

-- The reusable profile. An agent may suggest a fact; only a person confirms it, and only confirmed facts can leave.
CREATE TABLE partner_facts (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  topic        text NOT NULL CHECK (topic IN ('company','website','model','market','audience','document')),
  label        text NOT NULL CHECK (length(label) BETWEEN 2 AND 80),
  value        text NOT NULL CHECK (length(value) BETWEEN 1 AND 1000),
  source       text NOT NULL CHECK (length(source) BETWEEN 2 AND 300),
  -- open: partners may see it. ask: named to the owner before it is sent. never: stays here.
  share        text NOT NULL DEFAULT 'ask' CHECK (share IN ('open','ask','never')),
  confirmed_by uuid REFERENCES users(id) ON DELETE SET NULL,
  confirmed_at timestamptz,
  created_by   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX partner_facts_label ON partner_facts(workspace_id, topic, lower(label));

CREATE TABLE partners (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name            text NOT NULL CHECK (length(name) BETWEEN 2 AND 120),
  kind            text NOT NULL CHECK (kind IN ('manufacturer','affiliate_network','dropshipping','distributor','software','reseller','creator','other')),
  host            text CHECK (host = lower(host) AND length(host) <= 100),
  status          text NOT NULL DEFAULT 'found' CHECK (status IN ('found','proposed','submitted','approved','operational','rejected','ended')),
  -- What the status rests on. Never empty once something happened outside Torch.
  status_basis    text CHECK (length(status_basis) <= 500),
  status_by       text,
  status_at       timestamptz NOT NULL DEFAULT now(),
  suggested       text CHECK (suggested IN ('approved','rejected','operational','ended')),
  suggested_why   text CHECK (length(suggested_why) <= 500),
  site_checked_at timestamptz,
  site_ok         boolean,
  score           int CHECK (score BETWEEN 0 AND 100),
  reason          text CHECK (length(reason) <= 1000),
  contact_id      uuid REFERENCES contacts(id) ON DELETE SET NULL,
  contact_name    text CHECK (length(contact_name) <= 120),
  contact_email   text CHECK (contact_email = lower(contact_email) AND length(contact_email) <= 254),
  -- site: Torch read it on the partner's own website. owner: a person entered it.
  contact_from    text CHECK (contact_from IN ('site','owner')),
  next_step       text CHECK (length(next_step) <= 300),
  next_on         date,
  renews_on       date,
  renewal_told    date,
  agreement       text CHECK (length(agreement) <= 60000),
  agreement_title text CHECK (length(agreement_title) <= 160),
  created_by      text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (status IN ('found','proposed') OR (status_basis IS NOT NULL AND status_by IS NOT NULL)),
  CHECK ((contact_email IS NULL) = (contact_from IS NULL))
);
CREATE UNIQUE INDEX partners_host ON partners(workspace_id, host) WHERE host IS NOT NULL;
CREATE INDEX partners_status ON partners(workspace_id, status);

CREATE TABLE partner_evidence (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  partner_id   uuid NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
  url          text NOT NULL CHECK (length(url) <= 500),
  http_status  int NOT NULL,
  title        text,
  page_text    text NOT NULL,
  links        text[] NOT NULL DEFAULT '{}',
  read_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (partner_id, url)
);

-- One answer for each question about the terms. The quote was found word for word in the page or agreement it names.
CREATE TABLE partner_terms (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  partner_id   uuid NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
  term         text NOT NULL,
  answer       text NOT NULL CHECK (answer IN ('yes','limited','no','stated')),
  detail       text NOT NULL CHECK (length(detail) BETWEEN 1 AND 500),
  quote        text CHECK (length(quote) <= 1000),
  source       text NOT NULL CHECK (length(source) <= 500),
  recorded_by  text NOT NULL,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (partner_id, term)
);

CREATE TABLE partner_messages (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  partner_id   uuid NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
  kind         text NOT NULL CHECK (kind IN ('application','proposal','reply','follow_up','renewal')),
  -- email: Torch sends it after approval. form: a person fills in the partner's own form with it.
  way          text NOT NULL CHECK (way IN ('email','form')),
  subject      text NOT NULL CHECK (length(subject) BETWEEN 2 AND 200),
  body         text NOT NULL CHECK (length(body) BETWEEN 20 AND 6000),
  -- The confirmed facts it uses, as they were. A fact that changed since stops the message.
  facts        jsonb NOT NULL DEFAULT '[]',
  problems     text[] NOT NULL DEFAULT '{}',
  -- Changes with every edit, so an approval holds for one exact text.
  version      int NOT NULL DEFAULT 1,
  status       text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','queued','sent','unclear','failed','cancelled')),
  sent_to      text,
  simulated    boolean NOT NULL DEFAULT false,
  approved_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  approved_at  timestamptz,
  sent_at      timestamptz,
  note         text,
  created_by   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CHECK (status IN ('draft','cancelled') OR (approved_by IS NOT NULL OR approved_at IS NOT NULL))
);
CREATE INDEX partner_messages_partner ON partner_messages(partner_id, created_at);
ALTER TABLE outbound_messages ADD COLUMN partner_message_id uuid REFERENCES partner_messages(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX outbound_partner_message ON outbound_messages(partner_message_id) WHERE partner_message_id IS NOT NULL;

CREATE TABLE partner_events (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  partner_id   uuid NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
  kind         text NOT NULL,
  summary      text NOT NULL CHECK (length(summary) <= 4000),
  actor        text NOT NULL,
  simulated    boolean NOT NULL DEFAULT false,
  at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX partner_events_partner ON partner_events(partner_id, at DESC);

-- Results of a month, entered by a person or read from the partner platform. Never estimated.
CREATE TABLE partner_results (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  partner_id   uuid NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
  month        date NOT NULL CHECK (month = date_trunc('month', month)::date),
  currency     text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  source       text NOT NULL CHECK (source IN ('owner','infarate')),
  orders       int NOT NULL CHECK (orders >= 0),
  sales        bigint NOT NULL CHECK (sales >= 0),
  earned       bigint NOT NULL CHECK (earned >= 0),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (partner_id, month, currency, source)
);

-- Infarate is one client of the partnership work, with its own key for each brand. Torch works the same without it.
CREATE TABLE infarate_connections (
  workspace_id      uuid PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  base_url          text NOT NULL,
  secret_ciphertext text NOT NULL,
  mode              text NOT NULL CHECK (mode IN ('test','live')),
  account_name      text NOT NULL,
  permissions       text[] NOT NULL DEFAULT '{}',
  status            text NOT NULL DEFAULT 'connected' CHECK (status IN ('connected','refused')),
  checked_at        timestamptz NOT NULL DEFAULT now(),
  created_by        uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now()
);
-- A partner offered to Infarate's own provider list. Infarate decides; Torch keeps only its answer.
CREATE TABLE infarate_offers (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  partner_id   uuid NOT NULL UNIQUE REFERENCES partners(id) ON DELETE CASCADE,
  payload      jsonb NOT NULL,
  mode         text NOT NULL CHECK (mode IN ('test','live')),
  status       text NOT NULL CHECK (status IN ('sending','unclear','received','accepted','declined','failed')),
  provider_ref text,
  note         text,
  approved_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
