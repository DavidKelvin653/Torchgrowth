-- Orders taken in a chat or at the counter, and stock by option (size, colour). commerce_orders still holds paid sales only.
CREATE TABLE product_variants (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  product_id   uuid NOT NULL,
  -- Empty when the product has no options.
  name         text NOT NULL DEFAULT '' CHECK (length(name) <= 80),
  -- In the smallest unit. Empty means the product's own price.
  price        bigint CHECK (price > 0),
  cost         bigint CHECK (cost >= 0),
  -- May go below zero when more was sold than was counted; that shows as "count needed" and never blocks a payment.
  on_hand      int NOT NULL DEFAULT 0,
  reserved     int NOT NULL DEFAULT 0 CHECK (reserved >= 0),
  low_at       int CHECK (low_at >= 0),
  archived_at  timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id),
  FOREIGN KEY (workspace_id, product_id) REFERENCES products(workspace_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX product_variants_name ON product_variants(product_id, lower(name)) WHERE archived_at IS NULL;

CREATE TABLE open_orders (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  number       text NOT NULL,
  contact_id   uuid REFERENCES contacts(id) ON DELETE SET NULL,
  thread_id    uuid REFERENCES inbox_threads(id) ON DELETE SET NULL,
  status       text NOT NULL DEFAULT 'new' CHECK (status IN ('new','confirmed','paid','ready','delivered','cancelled')),
  walk_in      boolean NOT NULL DEFAULT false,
  -- A practice order never moves stock and never counts in any figure.
  test         boolean NOT NULL DEFAULT false,
  currency     text NOT NULL,
  subtotal     bigint NOT NULL,
  discount     bigint NOT NULL DEFAULT 0,
  address      text CHECK (length(address) <= 500),
  quote_id     uuid UNIQUE,
  invoice_id   uuid UNIQUE,
  stock_state  text NOT NULL DEFAULT 'none' CHECK (stock_state IN ('none','reserved','taken')),
  sold_by      uuid REFERENCES users(id) ON DELETE SET NULL,
  created_by   text NOT NULL,
  -- Makes a double tap on a counter sale count once.
  request_key  uuid,
  created_at   timestamptz NOT NULL DEFAULT now(),
  confirmed_at timestamptz,
  paid_at      timestamptz,
  ready_at     timestamptz,
  delivered_at timestamptz,
  cancelled_at timestamptz,
  UNIQUE (workspace_id, number),
  UNIQUE (workspace_id, request_key),
  UNIQUE (workspace_id, id),
  FOREIGN KEY (workspace_id, quote_id) REFERENCES invoices(workspace_id, id),
  FOREIGN KEY (workspace_id, invoice_id) REFERENCES invoices(workspace_id, id)
);
CREATE INDEX open_orders_status ON open_orders(workspace_id, status, created_at DESC);
CREATE TABLE open_order_items (
  id         bigserial PRIMARY KEY,
  order_id   uuid NOT NULL REFERENCES open_orders(id) ON DELETE CASCADE,
  variant_id uuid REFERENCES product_variants(id) ON DELETE SET NULL,
  name       text NOT NULL,
  quantity   int NOT NULL CHECK (quantity > 0),
  unit_price bigint NOT NULL CHECK (unit_price >= 0),
  -- The cost when it was sold, so a later price change does not rewrite past profit.
  unit_cost  bigint
);
CREATE INDEX open_order_items_order ON open_order_items(order_id);
CREATE INDEX open_order_items_variant ON open_order_items(variant_id);

CREATE TABLE stock_movements (
  id             bigserial PRIMARY KEY,
  workspace_id   uuid NOT NULL,
  variant_id     uuid NOT NULL,
  kind           text NOT NULL CHECK (kind IN ('opening','received','count','removed','reserved','released','sold','returned')),
  change         int NOT NULL,
  reserve_change int NOT NULL DEFAULT 0,
  on_hand        int NOT NULL,
  reserved       int NOT NULL,
  reason         text,
  order_id       uuid,
  actor          text NOT NULL,
  at             timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, variant_id) REFERENCES product_variants(workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX stock_movements_variant ON stock_movements(variant_id, id DESC);
CREATE FUNCTION stock_movement_locked() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Stock history cannot be changed'; END $$;
CREATE TRIGGER stock_movement_lock BEFORE UPDATE ON stock_movements FOR EACH ROW EXECUTE FUNCTION stock_movement_locked();
ALTER TABLE payment_settings ADD COLUMN next_order int NOT NULL DEFAULT 1;
