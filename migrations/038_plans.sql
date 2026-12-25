-- One monthly plan for businesses that joined through a sign-up link. Off until the owner of this installation sets a price.
-- A month is billed with an ordinary invoice from the owner's own brand, so payments, receipts and refunds have one source of truth.
CREATE TABLE billing_settings (
  only_one     boolean PRIMARY KEY DEFAULT true CHECK (only_one),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  is_on        boolean NOT NULL DEFAULT false,
  price        bigint NOT NULL CHECK (price > 0),
  currency     text NOT NULL CHECK (currency IN ('NGN','GHS','KES','ZAR','USD')),
  trial_days   int NOT NULL CHECK (trial_days BETWEEN 0 AND 90),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE subscriptions (
  workspace_id uuid PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  -- The price this business was shown when it started. A later change of the plan does not change it.
  price        bigint NOT NULL CHECK (price > 0),
  currency     text NOT NULL,
  free_until   timestamptz NOT NULL,
  cancelled_at timestamptz,
  told_for     timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE subscription_periods (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES subscriptions(workspace_id) ON DELETE CASCADE,
  invoice_id   uuid NOT NULL UNIQUE REFERENCES invoices(id) ON DELETE CASCADE,
  -- The end of cover this month was meant to follow.
  follows      timestamptz NOT NULL,
  -- Empty until the invoice is paid.
  starts_at    timestamptz,
  ends_at      timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CHECK ((starts_at IS NULL) = (ends_at IS NULL) AND (ends_at IS NULL OR ends_at > starts_at))
);
CREATE INDEX subscription_periods_ws ON subscription_periods(workspace_id);
