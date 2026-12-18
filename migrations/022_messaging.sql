-- Specialists S2: email and WhatsApp messaging (simulation by default; live providers locked), inbox, tickets.
CREATE TABLE messaging_channels (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id       uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  channel            text NOT NULL CHECK (channel IN ('email','whatsapp')),
  provider           text NOT NULL CHECK (provider IN ('simulated','resend','postmark','meta_cloud')),
  display_name       text NOT NULL,
  from_email         text,
  reply_to           text,
  sending_domain     text,
  domain_verified_at timestamptz,
  postal_address     text,
  phone_display      text,
  phone_number_id    text,
  waba_id            text,
  credentials_ciphertext text,
  credentials_key_version int,
  webhook_secret_ciphertext text,
  webhook_verify_token text,
  daily_limit        int NOT NULL DEFAULT 500 CHECK (daily_limit BETWEEN 1 AND 100000),
  weekly_marketing_cap int NOT NULL DEFAULT 3 CHECK (weekly_marketing_cap BETWEEN 1 AND 14),
  quiet_start        time NOT NULL DEFAULT '21:00',
  quiet_end          time NOT NULL DEFAULT '08:00',
  live_authorized_at timestamptz,
  live_authorized_by uuid REFERENCES users(id),
  status             text NOT NULL DEFAULT 'setup' CHECK (status IN ('setup','ready','paused')),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, channel),
  UNIQUE (workspace_id, id)
);

CREATE TABLE message_templates (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  channel       text NOT NULL CHECK (channel IN ('email','whatsapp')),
  name          text NOT NULL CHECK (name ~ '^[a-z0-9_]{2,60}$'),
  category      text NOT NULL CHECK (category IN ('marketing','utility')),
  language      text NOT NULL DEFAULT 'en',
  subject       text CHECK (length(subject) <= 150),
  body          text NOT NULL CHECK (length(body) BETWEEN 1 AND 10000),
  variables     text[] NOT NULL DEFAULT '{}',
  status        text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','pending','approved','rejected')),
  review_note   text,
  review_simulated boolean NOT NULL DEFAULT true,
  provider_template_id text,
  created_by    text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, channel, name, language),
  UNIQUE (workspace_id, id)
);

CREATE TABLE message_campaigns (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  channel       text NOT NULL CHECK (channel IN ('email','whatsapp')),
  name          text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  template_id   uuid NOT NULL,
  segment_id    uuid,
  status        text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','scheduled','sending','sent','paused','cancelled')),
  scheduled_at  timestamptz,
  approved_by   uuid REFERENCES users(id),
  approved_at   timestamptz,
  created_by    text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  started_at    timestamptz,
  finished_at   timestamptz,
  UNIQUE (workspace_id, id),
  FOREIGN KEY (workspace_id, template_id) REFERENCES message_templates(workspace_id, id),
  FOREIGN KEY (workspace_id, segment_id) REFERENCES segments(workspace_id, id)
);

CREATE TABLE message_sequences (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  channel       text NOT NULL CHECK (channel IN ('email','whatsapp')),
  name          text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  trigger       text NOT NULL CHECK (trigger IN ('signup','tag_added','became_customer','inactive')),
  trigger_value text,
  status        text NOT NULL DEFAULT 'paused' CHECK (status IN ('active','paused')),
  approved_by   uuid REFERENCES users(id),
  approved_at   timestamptz,
  created_by    text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id)
);
CREATE TABLE message_sequence_steps (
  sequence_id   uuid NOT NULL REFERENCES message_sequences(id) ON DELETE CASCADE,
  position      int  NOT NULL CHECK (position BETWEEN 1 AND 10),
  delay_hours   int  NOT NULL CHECK (delay_hours BETWEEN 0 AND 2160),
  template_id   uuid NOT NULL REFERENCES message_templates(id),
  PRIMARY KEY (sequence_id, position)
);
CREATE TABLE message_enrollments (
  sequence_id   uuid NOT NULL REFERENCES message_sequences(id) ON DELETE CASCADE,
  contact_id    uuid NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  next_position int  NOT NULL DEFAULT 1,
  next_at       timestamptz NOT NULL,
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('active','completed','stopped')),
  stop_reason   text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (sequence_id, contact_id)
);
CREATE INDEX message_enrollments_due ON message_enrollments(next_at) WHERE status='active';

CREATE TABLE outbound_messages (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  uuid NOT NULL,
  channel       text NOT NULL CHECK (channel IN ('email','whatsapp')),
  contact_id    uuid REFERENCES contacts(id) ON DELETE SET NULL,
  campaign_id   uuid REFERENCES message_campaigns(id) ON DELETE SET NULL,
  sequence_id   uuid REFERENCES message_sequences(id) ON DELETE SET NULL,
  template_id   uuid REFERENCES message_templates(id) ON DELETE SET NULL,
  thread_id     uuid,
  purpose       text NOT NULL CHECK (purpose IN ('marketing','service')),
  address       text NOT NULL,
  subject       text,
  body          text NOT NULL,
  status        text NOT NULL CHECK (status IN ('queued','sent','delivered','read','bounced','complained','failed','blocked','skipped')),
  reason        text,
  provider      text NOT NULL,
  provider_message_id text UNIQUE,
  simulated     boolean NOT NULL,
  token         text NOT NULL UNIQUE,
  links         text[] NOT NULL DEFAULT '{}',
  clicks        int NOT NULL DEFAULT 0,
  queued_at     timestamptz NOT NULL DEFAULT now(),
  not_before    timestamptz NOT NULL DEFAULT now(),
  sent_at       timestamptz,
  delivered_at  timestamptz,
  read_at       timestamptz,
  first_click_at timestamptz,
  unsubscribed_at timestamptz
);
CREATE INDEX outbound_queue ON outbound_messages(not_before) WHERE status='queued';
CREATE INDEX outbound_campaign ON outbound_messages(campaign_id, status);
CREATE INDEX outbound_contact ON outbound_messages(contact_id, queued_at DESC);
CREATE UNIQUE INDEX outbound_campaign_contact_uq ON outbound_messages(campaign_id, contact_id) WHERE campaign_id IS NOT NULL;

CREATE TABLE message_events (
  id          bigserial PRIMARY KEY,
  message_id  uuid NOT NULL REFERENCES outbound_messages(id) ON DELETE CASCADE,
  type        text NOT NULL,
  simulated   boolean NOT NULL,
  data        jsonb NOT NULL DEFAULT '{}',
  at          timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE inbox_threads (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id   uuid NOT NULL,
  contact_id     uuid NOT NULL,
  channel        text NOT NULL CHECK (channel IN ('email','whatsapp')),
  status         text NOT NULL DEFAULT 'open' CHECK (status IN ('open','pending','closed')),
  assigned_to    text NOT NULL DEFAULT 'agent:support',
  handover_reason text,
  last_inbound_at timestamptz,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, contact_id, channel),
  FOREIGN KEY (workspace_id, contact_id) REFERENCES contacts(workspace_id, id) ON DELETE CASCADE
);
CREATE TABLE inbox_messages (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id   uuid NOT NULL REFERENCES inbox_threads(id) ON DELETE CASCADE,
  direction   text NOT NULL CHECK (direction IN ('in','out')),
  body        text NOT NULL CHECK (length(body) <= 5000),
  author      text NOT NULL,
  outbound_id uuid REFERENCES outbound_messages(id) ON DELETE SET NULL,
  simulated   boolean NOT NULL,
  at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX inbox_messages_thread ON inbox_messages(thread_id, at);

CREATE TABLE support_tickets (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  contact_id   uuid NOT NULL,
  thread_id    uuid REFERENCES inbox_threads(id) ON DELETE SET NULL,
  subject      text NOT NULL CHECK (length(subject) BETWEEN 1 AND 160),
  status       text NOT NULL DEFAULT 'open' CHECK (status IN ('open','pending','resolved','closed')),
  priority     text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high','urgent')),
  assignee     text NOT NULL DEFAULT 'agent:support',
  created_by   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  resolved_at  timestamptz,
  FOREIGN KEY (workspace_id, contact_id) REFERENCES contacts(workspace_id, id) ON DELETE CASCADE
);
CREATE TABLE support_ticket_events (
  id         bigserial PRIMARY KEY,
  ticket_id  uuid NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
  actor      text NOT NULL,
  kind       text NOT NULL,
  body       text NOT NULL CHECK (length(body) <= 2000),
  at         timestamptz NOT NULL DEFAULT now()
);
