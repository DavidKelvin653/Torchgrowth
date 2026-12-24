-- Automatic answers to five plain questions. Every one is off until the owner switches it on.
ALTER TABLE business_dna DROP CONSTRAINT business_dna_category_check, ADD CONSTRAINT business_dna_category_check CHECK (category IN ('objective','offer','pricing','audience','behaviour','brand','voice','competitor','positioning','finance','budget','constraint','worked','failed','feedback','risk','location','hours','payment'));
CREATE TABLE auto_reply_rules (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  kind         text NOT NULL CHECK (kind IN ('price','availability','location','hours','payment')),
  enabled      boolean NOT NULL DEFAULT false,
  -- The verified statement that is sent word for word. Price and availability read the live records instead.
  dna_id       uuid REFERENCES business_dna(id) ON DELETE SET NULL,
  updated_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, kind)
);
ALTER TABLE inbox_settings ADD COLUMN auto_daily_limit int NOT NULL DEFAULT 30 CHECK (auto_daily_limit BETWEEN 1 AND 500);
-- One line per customer message that was looked at. The key makes a second answer to the same message impossible.
CREATE TABLE auto_replies (
  message_id   uuid PRIMARY KEY REFERENCES inbox_messages(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  thread_id    uuid NOT NULL REFERENCES inbox_threads(id) ON DELETE CASCADE,
  result       text NOT NULL CHECK (result IN ('answering','answered','person','left')),
  kinds        text[] NOT NULL DEFAULT '{}',
  reason       text,
  outbound_id  uuid REFERENCES outbound_messages(id) ON DELETE SET NULL,
  at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX auto_replies_day ON auto_replies(workspace_id, at DESC);
ALTER TABLE outbound_messages ADD COLUMN auto boolean NOT NULL DEFAULT false;
