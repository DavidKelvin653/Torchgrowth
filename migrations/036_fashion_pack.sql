-- Industry packs. The first one is for fashion vendors: making stages, promised dates, deposits, measurements and ready replies.
CREATE TABLE workspace_packs (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  pack         text NOT NULL CHECK (pack IN ('fashion')),
  -- { "steps": ["Sewing", ...], "depositPercent": 50 }
  settings     jsonb NOT NULL,
  added_by     text NOT NULL,
  added_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, pack)
);
CREATE TABLE quick_replies (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  title        text NOT NULL CHECK (length(title) BETWEEN 1 AND 60),
  body         text NOT NULL CHECK (length(body) BETWEEN 1 AND 1000),
  created_at   timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX quick_replies_title ON quick_replies(workspace_id, lower(title));
-- Goes when the customer is deleted.
CREATE TABLE customer_measurements (
  contact_id   uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  unit         text NOT NULL CHECK (unit IN ('in','cm')),
  sizes        jsonb NOT NULL,
  note         text CHECK (length(note) <= 500),
  updated_by   text NOT NULL,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, contact_id) REFERENCES contacts(workspace_id, id) ON DELETE CASCADE
);
ALTER TABLE open_orders
  ADD COLUMN ready_by date,
  ADD COLUMN step text CHECK (length(step) <= 40),
  ADD COLUMN work_note text CHECK (length(work_note) <= 1000),
  ADD COLUMN courier text CHECK (length(courier) <= 160),
  ADD COLUMN sent_out_at timestamptz,
  -- Set only on example orders. They are always practice orders too, and are removed together.
  ADD COLUMN sample_name text CHECK (length(sample_name) <= 60),
  ADD CONSTRAINT open_orders_sample CHECK (sample_name IS NULL OR test);
CREATE INDEX open_orders_ready_by ON open_orders(workspace_id, ready_by) WHERE status IN ('confirmed','paid');
ALTER TABLE outbound_messages DROP CONSTRAINT outbound_messages_invoice_kind_check;
ALTER TABLE outbound_messages ADD CONSTRAINT outbound_messages_invoice_kind_check CHECK (invoice_kind IN ('invoice','reminder','receipt','order_fitting','order_ready','order_out'));
