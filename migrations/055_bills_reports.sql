-- Bills the business still has to pay, bills that repeat, and one report for each finished month.
CREATE TABLE bill_repeats (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  supplier     text NOT NULL CHECK (length(supplier) BETWEEN 1 AND 80),
  category     text NOT NULL CHECK (length(category) BETWEEN 1 AND 60),
  currency     text NOT NULL,
  amount       bigint NOT NULL CHECK (amount BETWEEN 1 AND 10000000000000), -- follows the last bill of this kind
  every        text NOT NULL CHECK (every IN ('week','month','quarter','year')),
  starts_on    date NOT NULL, -- every later date is counted from here, so a bill on the 31st stays on the 31st
  made         int NOT NULL DEFAULT 0,
  stopped_at   timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id)
);
CREATE TABLE bills (
  id           uuid PRIMARY KEY, -- made by the form, so a double tap counts once
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  repeat_id    uuid,
  supplier     text NOT NULL CHECK (length(supplier) BETWEEN 1 AND 80),
  category     text NOT NULL CHECK (length(category) BETWEEN 1 AND 60),
  currency     text NOT NULL,
  amount       bigint NOT NULL CHECK (amount BETWEEN 1 AND 10000000000000),
  billed_on    date NOT NULL, -- the month it is a cost of, whenever it is paid
  due_on       date NOT NULL,
  months       int NOT NULL DEFAULT 1 CHECK (months BETWEEN 1 AND 12), -- a year's rent is a cost of twelve months
  noticed_at   timestamptz,
  removed_at   timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id),
  UNIQUE (repeat_id, due_on),
  FOREIGN KEY (workspace_id, repeat_id) REFERENCES bill_repeats(workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX bills_open ON bills(workspace_id, due_on) WHERE removed_at IS NULL;

-- Paying a bill is an expense that belongs to it. What was paid is always the sum of those, never a second number.
ALTER TABLE expenses ADD COLUMN bill_id uuid, ADD COLUMN request_key uuid, ADD UNIQUE (workspace_id, request_key), ADD FOREIGN KEY (workspace_id, bill_id) REFERENCES bills(workspace_id, id);
CREATE INDEX expenses_bill ON expenses(bill_id) WHERE bill_id IS NOT NULL;

-- What the report said on the day it was made. The page always works the month out again.
CREATE TABLE month_reports (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  month        date NOT NULL,
  data         jsonb NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, month)
);
