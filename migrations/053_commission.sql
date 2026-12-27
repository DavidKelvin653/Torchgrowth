-- Commission. Torch works out what people earned from money that really came in, and keeps every step. It never pays anybody: a person pays and writes it down.
CREATE TABLE sellers (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id      uuid REFERENCES users(id) ON DELETE SET NULL, -- empty for someone who does not use Torch
  name         text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  phone        text,
  email        text,
  may_message  boolean NOT NULL DEFAULT false, -- the owner says this person agreed to messages about commission
  active       boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id)
);
CREATE UNIQUE INDEX sellers_person ON sellers(workspace_id, user_id) WHERE user_id IS NOT NULL;

-- Rates belong to the business. An empty seller means everyone, an empty product and kind mean everything sold.
CREATE TABLE commission_rules (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  seller_id    uuid,
  product_id   uuid,
  product_kind text CHECK (product_kind IN ('book','course','service','other')),
  type         text NOT NULL CHECK (type IN ('percent','fixed')),
  rate_bp      integer CHECK (rate_bp BETWEEN 0 AND 10000), -- hundredths of a percent
  amount       bigint CHECK (amount BETWEEN 0 AND 10000000000000),
  currency     text,
  per          text CHECK (per IN ('item','sale')),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, seller_id) REFERENCES sellers(workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, product_id) REFERENCES products(workspace_id, id) ON DELETE CASCADE,
  CHECK (product_id IS NULL OR product_kind IS NULL),
  CHECK (CASE type WHEN 'percent' THEN rate_bp IS NOT NULL AND amount IS NULL AND currency IS NULL AND per IS NULL ELSE rate_bp IS NULL AND amount IS NOT NULL AND currency IS NOT NULL AND per IS NOT NULL END)
);
CREATE UNIQUE INDEX commission_rules_one ON commission_rules(workspace_id, seller_id, product_id, product_kind) NULLS NOT DISTINCT;

CREATE TABLE commission_teams (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name         text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  auto         boolean NOT NULL DEFAULT false, -- shares every sale that one of them makes
  active       boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id)
);
CREATE TABLE commission_team_members (
  team_id      uuid NOT NULL,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  seller_id    uuid NOT NULL,
  share_bp     integer NOT NULL CHECK (share_bp BETWEEN 1 AND 10000),
  PRIMARY KEY (team_id, seller_id),
  FOREIGN KEY (workspace_id, team_id) REFERENCES commission_teams(workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, seller_id) REFERENCES sellers(workspace_id, id) ON DELETE CASCADE
);

-- Who made a sale. No shares means: no commission, a person said so. `terms` is a copy of the rates, so a new rate never changes an old sale.
CREATE TABLE commission_sales (
  invoice_id   uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  counts       text NOT NULL CHECK (counts IN ('each','full')), -- with each payment, or when all is paid
  set_by       text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, invoice_id) REFERENCES invoices(workspace_id, id) ON DELETE CASCADE
);
CREATE TABLE commission_shares (
  invoice_id   uuid NOT NULL REFERENCES commission_sales(invoice_id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  seller_id    uuid NOT NULL,
  share_bp     integer NOT NULL CHECK (share_bp BETWEEN 1 AND 10000),
  terms        jsonb NOT NULL,
  PRIMARY KEY (invoice_id, seller_id),
  FOREIGN KEY (workspace_id, seller_id) REFERENCES sellers(workspace_id, id)
);
CREATE INDEX commission_shares_seller ON commission_shares(workspace_id, seller_id);

-- Agreed goals. Never edited: a changed goal is a new one, and the old one ends.
CREATE TABLE commission_targets (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name         text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  seller_id    uuid, -- one person
  team_id      uuid, -- a team together. Neither: every person by themselves
  period       text NOT NULL CHECK (period IN ('month','quarter')),
  metric       text NOT NULL CHECK (metric IN ('collected','sales')),
  goal         bigint NOT NULL CHECK (goal > 0),
  currency     text NOT NULL,
  reward       text NOT NULL CHECK (reward IN ('fixed','percent')),
  amount       bigint CHECK (amount > 0),
  rate_bp      integer CHECK (rate_bp BETWEEN 1 AND 10000),
  starts_on    date NOT NULL,
  ended_on     date,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id),
  FOREIGN KEY (workspace_id, seller_id) REFERENCES sellers(workspace_id, id),
  FOREIGN KEY (workspace_id, team_id) REFERENCES commission_teams(workspace_id, id),
  CHECK (seller_id IS NULL OR team_id IS NULL),
  CHECK ((reward='fixed') = (amount IS NOT NULL) AND (reward='percent') = (rate_bp IS NOT NULL))
);

CREATE TABLE commission_payouts (
  id           uuid PRIMARY KEY, -- made by the form, so a double tap counts once
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  seller_id    uuid NOT NULL,
  currency     text NOT NULL,
  amount       bigint NOT NULL CHECK (amount > 0),
  paid_on      date NOT NULL,
  method       text NOT NULL CHECK (method IN ('transfer','cash','other')),
  reference    text CHECK (length(reference) BETWEEN 1 AND 120),
  expense_id   uuid REFERENCES expenses(id) ON DELETE SET NULL,
  created_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  voided_at    timestamptz,
  UNIQUE (workspace_id, id),
  FOREIGN KEY (workspace_id, seller_id) REFERENCES sellers(workspace_id, id)
);
CREATE INDEX commission_payouts_seller ON commission_payouts(workspace_id, seller_id);
-- The same bank transfer cannot be written down twice.
CREATE UNIQUE INDEX commission_payouts_reference ON commission_payouts(workspace_id, lower(reference)) WHERE voided_at IS NULL AND reference IS NOT NULL;

-- The ledger. Lines are only added. What someone earned from a sale or a goal is the sum of its lines; a refund adds a line below zero.
-- Shown as: pending, approved (still held back), payable (approved, day reached, not paid), paid (has a payout), declined.
CREATE TABLE commission_entries (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  n            bigint GENERATED ALWAYS AS IDENTITY,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  seller_id    uuid NOT NULL,
  source       text NOT NULL, -- "invoice:<id>" or "target:<id>:<period>"
  invoice_id   uuid,
  target_id    uuid,
  currency     text NOT NULL,
  amount       bigint NOT NULL CHECK (amount <> 0),
  reverses     uuid REFERENCES commission_entries(id),
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','declined')),
  available_on date NOT NULL,
  payout_id    uuid,
  decided_by   text,
  decided_at   timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CHECK (payout_id IS NULL OR status='approved'),
  CHECK ((amount < 0) = (reverses IS NOT NULL)),
  CHECK ((invoice_id IS NULL) <> (target_id IS NULL)),
  FOREIGN KEY (workspace_id, seller_id) REFERENCES sellers(workspace_id, id),
  FOREIGN KEY (workspace_id, invoice_id) REFERENCES invoices(workspace_id, id),
  FOREIGN KEY (workspace_id, target_id) REFERENCES commission_targets(workspace_id, id),
  FOREIGN KEY (workspace_id, payout_id) REFERENCES commission_payouts(workspace_id, id)
);
CREATE INDEX commission_entries_seller ON commission_entries(workspace_id, seller_id, currency);
CREATE INDEX commission_entries_source ON commission_entries(source, seller_id);
CREATE FUNCTION commission_entry_locked() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF (NEW.id, NEW.workspace_id, NEW.seller_id, NEW.source, NEW.currency, NEW.amount, NEW.reverses, NEW.created_at, NEW.available_on) IS DISTINCT FROM (OLD.id, OLD.workspace_id, OLD.seller_id, OLD.source, OLD.currency, OLD.amount, OLD.reverses, OLD.created_at, OLD.available_on)
    THEN RAISE EXCEPTION 'A commission line cannot be changed'; END IF;
  IF OLD.payout_id IS NOT NULL AND NEW.payout_id IS NOT NULL AND OLD.payout_id <> NEW.payout_id THEN RAISE EXCEPTION 'This commission was already paid'; END IF;
  RETURN NEW; END $$;
CREATE TRIGGER commission_entry_locked BEFORE UPDATE ON commission_entries FOR EACH ROW EXECUTE FUNCTION commission_entry_locked();

ALTER TABLE payment_settings ADD COLUMN commission_counts text NOT NULL DEFAULT 'each' CHECK (commission_counts IN ('each','full'));
ALTER TABLE payment_settings ADD COLUMN commission_hold_days integer NOT NULL DEFAULT 0 CHECK (commission_hold_days BETWEEN 0 AND 90);
ALTER TABLE payment_settings ADD COLUMN commission_noticed text; -- the month ("2027-01") in which the owner was told that commission is ready
-- A message to a seller, after a manager's yes. `about` makes sure one event is told once.
ALTER TABLE outbound_messages ADD COLUMN seller_id uuid REFERENCES sellers(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX outbound_seller_once ON outbound_messages(seller_id, (params->>'about')) WHERE seller_id IS NOT NULL AND status NOT IN ('blocked','failed','skipped','bounced');
