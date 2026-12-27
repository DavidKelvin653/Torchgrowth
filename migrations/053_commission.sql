-- Commission. Torch works out what people earned from money that really came in. Paying them stays with the owner: Torch only writes down what was paid.
CREATE TABLE sellers (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id      uuid REFERENCES users(id) ON DELETE SET NULL, -- empty for someone who does not use Torch
  name         text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  rate_bp      integer NOT NULL CHECK (rate_bp BETWEEN 0 AND 10000), -- hundredths of a percent
  active       boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id)
);
CREATE UNIQUE INDEX sellers_person ON sellers(workspace_id, user_id) WHERE user_id IS NOT NULL;
-- Who made a sale and on what terms. The terms are copied here, so a new percentage never changes an old sale. No seller means: no commission, a person said so.
CREATE TABLE commission_sales (
  invoice_id   uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  seller_id    uuid,
  rate_bp      integer NOT NULL CHECK (rate_bp BETWEEN 0 AND 10000),
  counts       text NOT NULL CHECK (counts IN ('full','each')), -- when all is paid, or with each payment
  set_by       text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, invoice_id) REFERENCES invoices(workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, seller_id) REFERENCES sellers(workspace_id, id)
);
CREATE INDEX commission_sales_seller ON commission_sales(workspace_id, seller_id);
CREATE TABLE commission_payouts (
  id           uuid PRIMARY KEY, -- made by the form, so a double tap counts once
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  seller_id    uuid NOT NULL,
  currency     text NOT NULL,
  amount       bigint NOT NULL CHECK (amount > 0),
  paid_on      date NOT NULL,
  expense_id   uuid REFERENCES expenses(id) ON DELETE SET NULL,
  created_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  voided_at    timestamptz,
  FOREIGN KEY (workspace_id, seller_id) REFERENCES sellers(workspace_id, id)
);
CREATE INDEX commission_payouts_seller ON commission_payouts(workspace_id, seller_id) WHERE voided_at IS NULL;
ALTER TABLE payment_settings ADD COLUMN commission_counts text NOT NULL DEFAULT 'full' CHECK (commission_counts IN ('full','each'));
ALTER TABLE payment_settings ADD COLUMN commission_noticed text; -- the month ("2027-01") in which the owner was told that commission is ready
