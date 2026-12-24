-- Quotes, invoices and payments. Amounts are whole numbers in the smallest unit (kobo). Money never passes through Torch.
CREATE TABLE payment_accounts (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  provider      text NOT NULL DEFAULT 'paystack' CHECK (provider = 'paystack'),
  mode          text NOT NULL CHECK (mode IN ('test','live')),
  secret_ciphertext text NOT NULL,
  signing_ciphertext text,
  status        text NOT NULL DEFAULT 'connected' CHECK (status IN ('connected','rejected')),
  last_event_at timestamptz,
  created_by    uuid REFERENCES users(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, mode),
  UNIQUE (workspace_id, id)
);
CREATE TABLE payment_settings (
  workspace_id  uuid PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  reminders_on  boolean NOT NULL DEFAULT false,
  receipts_on   boolean NOT NULL DEFAULT false,
  reminder_days int[] NOT NULL DEFAULT '{-1,0,3}',
  pay_details   text CHECK (length(pay_details) <= 500),
  next_invoice  int NOT NULL DEFAULT 1,
  next_quote    int NOT NULL DEFAULT 1,
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE invoices (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  kind            text NOT NULL CHECK (kind IN ('quote','invoice')),
  number          text NOT NULL,
  contact_id      uuid REFERENCES contacts(id) ON DELETE SET NULL,
  -- A test invoice takes only test payments and never appears in totals.
  test            boolean NOT NULL DEFAULT false,
  status          text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','sent','part_paid','paid','cancelled','refunded','accepted','declined')),
  current_version int NOT NULL DEFAULT 1,
  sent_version    int,
  currency        text NOT NULL CHECK (currency IN ('NGN','GHS','KES','ZAR','USD')),
  -- The sent version's figures. "Overdue" is worked out from due_on, never stored.
  total           bigint NOT NULL DEFAULT 0 CHECK (total >= 0),
  deposit         bigint NOT NULL DEFAULT 0 CHECK (deposit >= 0),
  received        bigint NOT NULL DEFAULT 0 CHECK (received >= 0),
  refunded        bigint NOT NULL DEFAULT 0 CHECK (refunded >= 0),
  due_on          date,
  disputed_at     timestamptz,
  source_type     text CHECK (source_type IN ('quote','thread','order','deal')),
  source_id       uuid,
  public_token    text NOT NULL UNIQUE,
  order_state     text CHECK (order_state IN ('paid','refunded')),
  created_by      text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  sent_at         timestamptz,
  paid_at         timestamptz,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, number),
  UNIQUE (workspace_id, id)
);
CREATE UNIQUE INDEX invoices_one_per_quote ON invoices(source_id) WHERE source_type='quote';
CREATE INDEX invoices_open ON invoices(workspace_id, due_on) WHERE status IN ('sent','part_paid');
CREATE TABLE invoice_versions (
  invoice_id uuid NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  version    int NOT NULL,
  content    jsonb NOT NULL,
  subtotal   bigint NOT NULL,
  tax        bigint NOT NULL,
  total      bigint NOT NULL CHECK (total >= 0),
  sent_at    timestamptz,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (invoice_id, version)
);
CREATE FUNCTION invoice_version_locked() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.sent_at IS NOT NULL THEN RAISE EXCEPTION 'A sent invoice version cannot be changed'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER invoice_version_lock BEFORE UPDATE ON invoice_versions FOR EACH ROW EXECUTE FUNCTION invoice_version_locked();

CREATE TABLE payments (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  invoice_id   uuid,
  account_id   uuid,
  source       text NOT NULL CHECK (source IN ('paystack','cash','transfer','card_terminal')),
  mode         text NOT NULL CHECK (mode IN ('test','live','manual')),
  reference    text NOT NULL UNIQUE,
  expected     bigint NOT NULL CHECK (expected > 0),
  amount       bigint NOT NULL DEFAULT 0 CHECK (amount >= 0),
  refunded     bigint NOT NULL DEFAULT 0 CHECK (refunded >= 0),
  currency     text NOT NULL,
  status       text NOT NULL CHECK (status IN ('pending','confirmed','failed','abandoned','review','set_aside','void')),
  reason       text,
  provider_id  text,
  pay_url      text,
  recorded_by  uuid REFERENCES users(id),
  recorded_name text,
  receipt_token text NOT NULL UNIQUE,
  paid_at      timestamptz,
  checked_at   timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CHECK (refunded <= amount),
  FOREIGN KEY (workspace_id, invoice_id) REFERENCES invoices(workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (account_id) REFERENCES payment_accounts(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX payments_provider ON payments(account_id, provider_id) WHERE provider_id IS NOT NULL;
CREATE INDEX payments_invoice ON payments(invoice_id);
CREATE INDEX payments_open ON payments(created_at) WHERE status='pending';
-- Only what is needed to look the payment up again. The provider's message itself holds personal details and is not kept.
CREATE TABLE payment_events (
  id          bigserial PRIMARY KEY,
  account_id  uuid NOT NULL REFERENCES payment_accounts(id) ON DELETE CASCADE,
  body_hash   text NOT NULL,
  type        text NOT NULL,
  reference   text,
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  attempts    int NOT NULL DEFAULT 0,
  result      text,
  UNIQUE (account_id, body_hash)
);
CREATE INDEX payment_events_open ON payment_events(received_at) WHERE processed_at IS NULL;

CREATE TABLE payment_promises (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  invoice_id  uuid NOT NULL,
  quote       text NOT NULL CHECK (length(quote) <= 300),
  promised_on date NOT NULL,
  status      text NOT NULL DEFAULT 'suggested' CHECK (status IN ('suggested','confirmed','dismissed')),
  decided_by  uuid REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, invoice_id) REFERENCES invoices(workspace_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX payment_promises_open ON payment_promises(invoice_id) WHERE status='suggested';
CREATE TABLE invoice_reminders (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  invoice_id uuid NOT NULL,
  kind       text NOT NULL CHECK (kind IN ('schedule','promise','manual')),
  for_date   date NOT NULL,
  status     text NOT NULL CHECK (status IN ('queued','not_sent')),
  reason     text,
  outbound_id uuid REFERENCES outbound_messages(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (invoice_id, for_date),
  FOREIGN KEY (workspace_id, invoice_id) REFERENCES invoices(workspace_id, id) ON DELETE CASCADE
);
CREATE TABLE expenses (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  spent_on     date NOT NULL,
  amount       bigint NOT NULL CHECK (amount > 0),
  currency     text NOT NULL,
  category     text NOT NULL CHECK (length(category) BETWEEN 1 AND 60),
  note         text CHECK (length(note) <= 300),
  created_by   uuid REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  removed_at   timestamptz
);
CREATE INDEX expenses_by_day ON expenses(workspace_id, spent_on) WHERE removed_at IS NULL;

-- Messages about an invoice are checked again when they are sent, and may carry invoice values for a template.
ALTER TABLE outbound_messages ADD COLUMN invoice_id uuid REFERENCES invoices(id) ON DELETE SET NULL, ADD COLUMN invoice_kind text CHECK (invoice_kind IN ('invoice','reminder','receipt')), ADD COLUMN params jsonb;
