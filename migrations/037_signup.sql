-- New businesses join through a link the owner of this installation makes. There is no open sign-up: Torch sends no email yet,
-- so an address could not be checked. Only the hash of a link is stored.
CREATE TABLE signup_links (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash   text NOT NULL UNIQUE,
  note         text CHECK (length(note) <= 80),
  max_accounts int NOT NULL CHECK (max_accounts BETWEEN 1 AND 100),
  used         int NOT NULL DEFAULT 0 CHECK (used <= max_accounts),
  expires_at   timestamptz NOT NULL,
  revoked_at   timestamptz,
  created_by   uuid NOT NULL REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE workspace_setup (
  workspace_id     uuid PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  business         text NOT NULL CHECK (business IN ('fashion','shop','services','other')),
  currency         text NOT NULL CHECK (currency IN ('NGN','GHS','KES','ZAR','USD')),
  signup_link_id   uuid REFERENCES signup_links(id),
  first_invoice_id uuid REFERENCES invoices(id) ON DELETE SET NULL,
  -- How long it took a new business to send its first invoice.
  first_invoice_at timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now()
);
-- Made by the owner of the installation for someone who forgot their password. Works once.
CREATE TABLE password_links (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  used_at    timestamptz,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
