-- Real WhatsApp customers: each message stored once, media, waiting chats, message costs, and sends that can be unclear.
ALTER TABLE outbound_messages DROP CONSTRAINT outbound_messages_status_check;
ALTER TABLE outbound_messages ADD CONSTRAINT outbound_messages_status_check CHECK (status IN ('queued','sending','sent','delivered','read','bounced','complained','failed','blocked','skipped','unclear'));
ALTER TABLE outbound_messages ADD COLUMN claimed_at timestamptz, ADD COLUMN cost numeric(12,4), ADD COLUMN cost_category text CHECK (cost_category IN ('marketing','utility','service'));
CREATE INDEX outbound_sending ON outbound_messages(claimed_at) WHERE status='sending';
CREATE INDEX outbound_costs ON outbound_messages(workspace_id, sent_at) WHERE cost IS NOT NULL;

ALTER TABLE inbox_messages ADD COLUMN external_id text, ADD COLUMN media_kind text CHECK (media_kind IN ('image','audio')), ADD COLUMN media_id text, ADD COLUMN media_type text, ADD COLUMN media_state text CHECK (media_state IN ('waiting','ready','failed')), ADD COLUMN media_tries int NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX inbox_messages_once ON inbox_messages(thread_id, external_id) WHERE external_id IS NOT NULL;
CREATE INDEX inbox_messages_external ON inbox_messages(external_id) WHERE external_id IS NOT NULL;
CREATE INDEX inbox_messages_media ON inbox_messages(at) WHERE media_state='waiting';

ALTER TABLE inbox_threads ADD COLUMN waiting_since timestamptz, ADD COLUMN alerted_at timestamptz, ADD COLUMN escalated_at timestamptz, ADD COLUMN closing_alert_at timestamptz, ADD COLUMN followed_up_at timestamptz;
CREATE INDEX inbox_threads_waiting ON inbox_threads(workspace_id, waiting_since) WHERE waiting_since IS NOT NULL;

CREATE TABLE inbox_settings (
  workspace_id    uuid PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  wait_minutes    int NOT NULL DEFAULT 15 CHECK (wait_minutes BETWEEN 5 AND 1440),
  open_days       int[] NOT NULL DEFAULT '{1,2,3,4,5,6}',
  opens           time NOT NULL DEFAULT '09:00',
  closes          time NOT NULL DEFAULT '18:00',
  follow_up_on    boolean NOT NULL DEFAULT false,
  follow_up_text  text NOT NULL DEFAULT 'Hello, just checking in. Do you still need help with this?' CHECK (length(follow_up_text) BETWEEN 5 AND 500),
  -- What Meta charges for one message, typed in by the owner from Meta's own rate list.
  rate_marketing  numeric(12,4) CHECK (rate_marketing >= 0),
  rate_utility    numeric(12,4) CHECK (rate_utility >= 0),
  rate_service    numeric(12,4) CHECK (rate_service >= 0),
  rate_currency   text NOT NULL DEFAULT 'NGN',
  monthly_limit   numeric(14,2) CHECK (monthly_limit > 0),
  warned_month    text,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (opens < closes),
  CHECK (monthly_limit IS NULL OR (rate_marketing IS NOT NULL AND rate_utility IS NOT NULL AND rate_service IS NOT NULL))
);
