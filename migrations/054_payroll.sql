-- Payroll. Torch prepares the pay, the owner approves it, pays outside Torch and writes it down. Nothing here can move money or works out tax.
-- Bank account and identity numbers have no place here on purpose.
CREATE TABLE staff (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id      uuid REFERENCES users(id) ON DELETE SET NULL, -- empty for someone who does not use Torch
  name         text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  job          text CHECK (length(job) <= 120),
  phone        text,
  email        text,
  may_message  boolean NOT NULL DEFAULT false, -- the owner says this person agreed to messages about pay
  salary       bigint NOT NULL CHECK (salary BETWEEN 0 AND 10000000000000),
  currency     text NOT NULL,
  every        text NOT NULL CHECK (every IN ('month','week')),
  starts_on    date NOT NULL,
  ends_on      date,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id),
  CHECK (ends_on IS NULL OR ends_on >= starts_on)
);
CREATE UNIQUE INDEX staff_person ON staff(workspace_id, user_id) WHERE user_id IS NOT NULL;

-- Allowances and deductions the owner enters. No person means everybody; no period means every time.
CREATE TABLE pay_items (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  staff_id     uuid,
  name         text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  kind         text NOT NULL CHECK (kind IN ('add','deduct')),
  amount       bigint CHECK (amount BETWEEN 1 AND 10000000000000),
  currency     text,
  rate_bp      integer CHECK (rate_bp BETWEEN 1 AND 10000), -- of the salary of that period
  kept_back      boolean NOT NULL DEFAULT false, -- kept back to pay to somebody else, such as a pension
  only_on      date, -- first day of the one period it is for
  ended_at     timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, staff_id) REFERENCES staff(workspace_id, id) ON DELETE CASCADE,
  CHECK ((amount IS NULL) <> (rate_bp IS NULL) AND (amount IS NULL) = (currency IS NULL)),
  CHECK (NOT kept_back OR kind='deduct'),
  CHECK (only_on IS NULL OR staff_id IS NOT NULL)
);

CREATE TABLE staff_advances (
  id           uuid PRIMARY KEY, -- made by the form, so a double tap counts once
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  staff_id     uuid NOT NULL,
  amount       bigint NOT NULL CHECK (amount > 0),
  back         bigint NOT NULL CHECK (back > 0), -- taken from each pay
  currency     text NOT NULL,
  given_on     date NOT NULL,
  expense_id   uuid REFERENCES expenses(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  voided_at    timestamptz,
  UNIQUE (workspace_id, id),
  FOREIGN KEY (workspace_id, staff_id) REFERENCES staff(workspace_id, id)
);

CREATE TABLE payroll_payments (
  id           uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  currency     text NOT NULL,
  amount       bigint NOT NULL CHECK (amount > 0),
  paid_on      date NOT NULL,
  method       text NOT NULL CHECK (method IN ('transfer','cash','other')),
  reference    text CHECK (length(reference) BETWEEN 1 AND 120),
  expense_id   uuid REFERENCES expenses(id) ON DELETE SET NULL,
  created_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  voided_at    timestamptz,
  UNIQUE (workspace_id, id)
);

-- A pay that was approved, with a copy of every line. A new salary never changes an old payslip.
CREATE TABLE payslips (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  staff_id     uuid NOT NULL,
  starts_on    date NOT NULL,
  ends_on      date NOT NULL,
  currency     text NOT NULL,
  gross        bigint NOT NULL CHECK (gross >= 0),
  net          bigint NOT NULL CHECK (net >= 0),
  lines        jsonb NOT NULL,
  skipped      boolean NOT NULL DEFAULT false, -- a person said: no pay for this period
  payment_id   uuid,
  approved_by  text NOT NULL,
  approved_at  timestamptz NOT NULL DEFAULT now(),
  voided_at    timestamptz,
  UNIQUE (workspace_id, id),
  CHECK (payment_id IS NULL OR (voided_at IS NULL AND NOT skipped)),
  FOREIGN KEY (workspace_id, staff_id) REFERENCES staff(workspace_id, id),
  FOREIGN KEY (workspace_id, payment_id) REFERENCES payroll_payments(workspace_id, id)
);
-- One pay for each person and period, however often someone taps.
CREATE UNIQUE INDEX payslips_once ON payslips(staff_id, starts_on) WHERE voided_at IS NULL;
CREATE TABLE payslip_advances (
  payslip_id   uuid NOT NULL REFERENCES payslips(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  advance_id   uuid NOT NULL,
  amount       bigint NOT NULL CHECK (amount > 0),
  PRIMARY KEY (payslip_id, advance_id),
  FOREIGN KEY (workspace_id, advance_id) REFERENCES staff_advances(workspace_id, id)
);
CREATE FUNCTION payslip_locked() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF (NEW.id, NEW.workspace_id, NEW.staff_id, NEW.starts_on, NEW.ends_on, NEW.currency, NEW.gross, NEW.net, NEW.lines, NEW.skipped, NEW.approved_at) IS DISTINCT FROM (OLD.id, OLD.workspace_id, OLD.staff_id, OLD.starts_on, OLD.ends_on, OLD.currency, OLD.gross, OLD.net, OLD.lines, OLD.skipped, OLD.approved_at)
    THEN RAISE EXCEPTION 'An approved payslip cannot be changed'; END IF;
  IF OLD.payment_id IS NOT NULL AND NEW.payment_id IS NOT NULL AND OLD.payment_id <> NEW.payment_id THEN RAISE EXCEPTION 'This pay was already paid'; END IF;
  RETURN NEW; END $$;
CREATE TRIGGER payslip_locked BEFORE UPDATE ON payslips FOR EACH ROW EXECUTE FUNCTION payslip_locked();

ALTER TABLE payment_settings ADD COLUMN payday integer NOT NULL DEFAULT 28 CHECK (payday BETWEEN 1 AND 31);
ALTER TABLE payment_settings ADD COLUMN payroll_noticed text; -- the last month and week in which the owner was told that pay is ready
ALTER TABLE outbound_messages ADD COLUMN staff_id uuid REFERENCES staff(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX outbound_staff_once ON outbound_messages(staff_id, (params->>'about')) WHERE staff_id IS NOT NULL AND status NOT IN ('blocked','failed','skipped','bounced');
