-- The next step for each chat and sale, prepared by Torch and waiting for one tap. Preparing changes nothing else.
CREATE TABLE prepared_work (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  kind         text NOT NULL CHECK (kind IN ('order','reply','confirm','nudge','tell','remind','restock','none')),
  -- What it is about: a message, an order, an invoice or a week. Never prepared twice, so "Not now" stays decided.
  key          text NOT NULL,
  contact_id   uuid REFERENCES contacts(id) ON DELETE CASCADE,
  thread_id    uuid REFERENCES inbox_threads(id) ON DELETE CASCADE,
  message_id   uuid REFERENCES inbox_messages(id) ON DELETE CASCADE,
  order_id     uuid REFERENCES open_orders(id) ON DELETE CASCADE,
  invoice_id   uuid REFERENCES invoices(id) ON DELETE CASCADE,
  data         jsonb NOT NULL DEFAULT '{}',
  read_by      text NOT NULL DEFAULT 'records' CHECK (read_by IN ('records','ai')),
  practice     boolean NOT NULL DEFAULT false,
  status       text NOT NULL DEFAULT 'open' CHECK (status IN ('open','doing','done','dismissed','stale','unclear')),
  auto_tried   boolean NOT NULL DEFAULT false,
  note         text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  decided_at   timestamptz,
  decided_by   text,
  UNIQUE (workspace_id, key)
);
CREATE INDEX prepared_open ON prepared_work(workspace_id, created_at) WHERE status IN ('open','doing');
CREATE INDEX prepared_thread ON prepared_work(thread_id) WHERE thread_id IS NOT NULL;
-- Both are the owner's decision and off until then: customers' words go to the AI provider, and fixed messages go out without a tap.
CREATE TABLE work_settings (
  workspace_id uuid PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  read_ai      boolean NOT NULL DEFAULT false,
  follow_up    boolean NOT NULL DEFAULT false,
  updated_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at   timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE outbound_messages DROP CONSTRAINT outbound_messages_invoice_kind_check;
ALTER TABLE outbound_messages ADD CONSTRAINT outbound_messages_invoice_kind_check CHECK (invoice_kind IN ('invoice','reminder','receipt','order_fitting','order_ready','order_out','order_waiting'));
