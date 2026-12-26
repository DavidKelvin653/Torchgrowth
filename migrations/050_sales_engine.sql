-- Selling for any kind of business: which details its items have, what each customer is looking for, and booked times.
CREATE TABLE sales_setup (
  workspace_id uuid PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  industry     text NOT NULL CHECK (industry ~ '^[a-z_]{2,30}$'),
  -- What the business calls things, its details, hours and booking rules. Checked by the application (src/sales/setup.ts).
  settings     jsonb NOT NULL,
  updated_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at   timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE products ADD COLUMN details jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(details)='object' AND length(details::text) <= 6000);
ALTER TABLE products ADD COLUMN availability text NOT NULL DEFAULT 'available' CHECK (availability IN ('available','reserved','sold'));

CREATE TABLE sales_wants (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  contact_id   uuid NOT NULL,
  thread_id    uuid REFERENCES inbox_threads(id) ON DELETE SET NULL,
  wish         jsonb NOT NULL,
  -- What was already shown, so nobody hears about the same item twice.
  offered      uuid[] NOT NULL DEFAULT '{}',
  practice     boolean NOT NULL DEFAULT false,
  status       text NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  told_at      timestamptz,
  created_by   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, contact_id) REFERENCES contacts(workspace_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX sales_wants_one ON sales_wants(workspace_id, contact_id, practice) WHERE status='open';

CREATE TABLE bookings (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  contact_id   uuid NOT NULL,
  product_id   uuid REFERENCES products(id) ON DELETE SET NULL,
  starts_at    timestamptz NOT NULL,
  ends_at      timestamptz NOT NULL,
  status       text NOT NULL DEFAULT 'booked' CHECK (status IN ('booked','came','missed','cancelled')),
  -- The customer still has to hear about this change.
  tell         text CHECK (tell IN ('booked','moved','cancelled')),
  practice     boolean NOT NULL DEFAULT false,
  created_by   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  status_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at),
  FOREIGN KEY (workspace_id, contact_id) REFERENCES contacts(workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX bookings_time ON bookings(workspace_id, starts_at);

ALTER TABLE prepared_work DROP CONSTRAINT prepared_work_kind_check;
ALTER TABLE prepared_work ADD CONSTRAINT prepared_work_kind_check CHECK (kind IN ('order','reply','confirm','nudge','tell','remind','restock','none','book','visit','match'));
