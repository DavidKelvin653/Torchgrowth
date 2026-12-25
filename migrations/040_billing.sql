-- Several plans, monthly or yearly, discounts, complimentary use, and optional automatic payments with the payer's consent.
CREATE TABLE plans (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  description text NOT NULL DEFAULT '',
  -- Smallest unit. At least one of the two.
  price_month bigint CHECK (price_month >= 100),
  price_year  bigint CHECK (price_year >= 100),
  currency    text NOT NULL CHECK (currency IN ('NGN','GHS','KES','ZAR','USD')),
  features    text[] NOT NULL DEFAULT '{}',
  -- A key that is absent means no limit.
  limits      jsonb NOT NULL DEFAULT '{}',
  sort        int NOT NULL DEFAULT 0,
  archived_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (price_month IS NOT NULL OR price_year IS NOT NULL)
);
ALTER TABLE billing_settings ADD COLUMN grace_days int NOT NULL DEFAULT 7 CHECK (grace_days BETWEEN 0 AND 60), ADD COLUMN autopay boolean NOT NULL DEFAULT false, ADD COLUMN default_plan_id uuid REFERENCES plans(id);
-- The single price becomes the first plan, with everything in it, so nobody loses anything.
INSERT INTO plans(name, price_month, currency, features) SELECT 'Torch', GREATEST(price, 100), currency, '{bulk,social,domain}' FROM billing_settings;
UPDATE billing_settings SET default_plan_id=(SELECT id FROM plans LIMIT 1);
ALTER TABLE billing_settings DROP COLUMN price, DROP COLUMN currency;

-- One code or direct discount. Codes are for the price of a plan; no agent makes or uses them.
CREATE TABLE plan_promos (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code       text NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9]{4,24}$'),
  percent    int NOT NULL CHECK (percent BETWEEN 1 AND 90),
  payments   int NOT NULL CHECK (payments BETWEEN 1 AND 36),
  plan_id    uuid REFERENCES plans(id),
  every      text CHECK (every IN ('month','year')),
  max_uses   int CHECK (max_uses > 0),
  expires_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE subscriptions ADD COLUMN plan_id uuid REFERENCES plans(id), ADD COLUMN every text NOT NULL DEFAULT 'month' CHECK (every IN ('month','year')), ADD COLUMN comp_since timestamptz, ADD COLUMN comp_note text, ADD COLUMN told_at timestamptz;
UPDATE subscriptions SET plan_id=(SELECT id FROM plans LIMIT 1);
ALTER TABLE subscriptions ALTER COLUMN plan_id SET NOT NULL;
CREATE TABLE subscription_discounts (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES subscriptions(workspace_id) ON DELETE CASCADE,
  promo_id     uuid REFERENCES plan_promos(id),
  percent      int NOT NULL CHECK (percent BETWEEN 1 AND 90),
  payments     int NOT NULL CHECK (payments BETWEEN 1 AND 36),
  plan_id      uuid REFERENCES plans(id),
  every        text CHECK (every IN ('month','year')),
  created_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  ended_at     timestamptz,
  UNIQUE (workspace_id, promo_id)
);
CREATE UNIQUE INDEX subscription_discounts_one ON subscription_discounts(workspace_id) WHERE ended_at IS NULL;

ALTER TABLE subscription_periods ADD COLUMN plan_id uuid REFERENCES plans(id), ADD COLUMN months int NOT NULL DEFAULT 1 CHECK (months IN (1,12)), ADD COLUMN discount_id uuid REFERENCES subscription_discounts(id) ON DELETE SET NULL;
UPDATE subscription_periods SET plan_id=(SELECT id FROM plans LIMIT 1);
ALTER TABLE subscription_periods ALTER COLUMN plan_id SET NOT NULL;

-- What a person agreed to, word for word. The row stays after it ends; the card itself is erased then.
CREATE TABLE autopay_consents (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    uuid NOT NULL REFERENCES subscriptions(workspace_id) ON DELETE CASCADE,
  user_id         uuid REFERENCES users(id) ON DELETE SET NULL,
  wording         text NOT NULL,
  max_amount      bigint NOT NULL CHECK (max_amount > 0),
  currency        text NOT NULL,
  every           text NOT NULL CHECK (every IN ('month','year')),
  plan_id         uuid NOT NULL REFERENCES plans(id),
  given_at        timestamptz NOT NULL DEFAULT now(),
  -- Filled from Paystack's own answer about the payment this person made after agreeing.
  account_id      uuid REFERENCES payment_accounts(id) ON DELETE SET NULL,
  card_ciphertext text,
  card_email      text,
  card_brand      text,
  card_last4      text CHECK (card_last4 ~ '^[0-9]{4}$'),
  card_ends       date,
  ended_at        timestamptz,
  end_reason      text,
  CHECK (ended_at IS NULL OR card_ciphertext IS NULL)
);
CREATE UNIQUE INDEX autopay_consents_one ON autopay_consents(workspace_id) WHERE ended_at IS NULL;
ALTER TABLE payments ADD COLUMN auto boolean NOT NULL DEFAULT false, ADD COLUMN consent_id uuid REFERENCES autopay_consents(id) ON DELETE SET NULL;
-- The database itself refuses a second automatic charge while the first is not yet clear.
CREATE UNIQUE INDEX payments_one_auto ON payments(invoice_id) WHERE auto AND status='pending';
