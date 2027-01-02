-- The member network: people who chose to be in it, what they look for, and introductions that both sides agree to.
-- To undo: DROP TABLE network_handoffs, network_reports, network_blocks, network_intros, network_listings, network_members; DELETE FROM system_settings WHERE key='network';
CREATE TABLE network_members (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),   -- what others may know; never the account
  user_id      uuid NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  name         text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  headline     text NOT NULL DEFAULT '' CHECK (length(headline) <= 160),
  about        text NOT NULL DEFAULT '' CHECK (length(about) <= 800),
  place        text NOT NULL DEFAULT '' CHECK (length(place) <= 120),
  available    text NOT NULL DEFAULT '' CHECK (length(available) <= 160),
  skills       text[] NOT NULL DEFAULT '{}',
  kinds        text[] NOT NULL DEFAULT '{}',
  found        boolean NOT NULL DEFAULT false,               -- may people with a fitting request see this person
  adult_at     timestamptz NOT NULL,
  suspended_at timestamptz,
  suspended_why text,
  left_at      timestamptz,                                  -- emptied, but kept, so that a block and a no outlive leaving and coming back
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE network_listings (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id  uuid NOT NULL REFERENCES network_members(id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('hiring','project','creator','mentorship','collaboration')),
  title      text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 120),
  body       text NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 3000),
  pay        text NOT NULL CHECK (pay IN ('paid','share','unpaid')),
  pay_note   text NOT NULL DEFAULT '' CHECK (length(pay_note) <= 160),
  timing     text NOT NULL DEFAULT '' CHECK (length(timing) <= 160),
  place      text NOT NULL DEFAULT '' CHECK (length(place) <= 120),
  eligible   text NOT NULL DEFAULT '' CHECK (length(eligible) <= 300),
  skills     text[] NOT NULL DEFAULT '{}',
  brief      text NOT NULL DEFAULT '' CHECK (length(brief) <= 6000),   -- only for somebody both sides said yes to
  closes_on  date NOT NULL,
  state      text NOT NULL CHECK (state IN ('waiting','open','refused','suspended','closed')),
  held       text[] NOT NULL DEFAULT '{}',
  decided_at timestamptz,
  decided_why text,
  passed_at  timestamptz,                                    -- a person looked at it and let it through
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX network_listings_open ON network_listings(closes_on) WHERE state='open';
CREATE INDEX network_listings_member ON network_listings(member_id);
CREATE TABLE network_intros (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id  uuid NOT NULL REFERENCES network_listings(id) ON DELETE CASCADE,
  from_id     uuid NOT NULL REFERENCES network_members(id) ON DELETE CASCADE,
  to_id       uuid NOT NULL REFERENCES network_members(id) ON DELETE CASCADE,
  message     text NOT NULL CHECK (length(btrim(message)) BETWEEN 1 AND 800),
  from_contact text NOT NULL CHECK (length(btrim(from_contact)) BETWEEN 1 AND 200),
  to_contact  text,
  state       text NOT NULL DEFAULT 'asked' CHECK (state IN ('asked','accepted','declined','withdrawn','ended')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  answered_at timestamptz,
  CHECK (from_id <> to_id), CHECK (state <> 'accepted' OR to_contact IS NOT NULL)
);
-- One request between two people for one listing, for good: a no is not asked again.
CREATE UNIQUE INDEX network_intros_once ON network_intros(listing_id, LEAST(from_id, to_id), GREATEST(from_id, to_id));
CREATE INDEX network_intros_to ON network_intros(to_id, state);
CREATE INDEX network_intros_from ON network_intros(from_id, created_at);
CREATE TABLE network_blocks (
  member_id  uuid NOT NULL REFERENCES network_members(id) ON DELETE CASCADE,
  blocked_id uuid NOT NULL REFERENCES network_members(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (member_id, blocked_id), CHECK (member_id <> blocked_id)
);
CREATE TABLE network_reports (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  by_id       uuid REFERENCES network_members(id) ON DELETE SET NULL,
  about_id    uuid REFERENCES network_members(id) ON DELETE SET NULL,
  listing_id  uuid REFERENCES network_listings(id) ON DELETE SET NULL,
  why         text NOT NULL CHECK (why IN ('money','false','hurtful','spam','other')),
  note        text NOT NULL DEFAULT '' CHECK (length(note) <= 1000),
  shown       text NOT NULL CHECK (length(shown) <= 4000),   -- what it said when it was reported
  created_at  timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  resolution  text CHECK (length(resolution) BETWEEN 1 AND 500),
  CHECK ((resolved_at IS NULL) = (resolution IS NULL))
);
CREATE UNIQUE INDEX network_reports_once ON network_reports(by_id, COALESCE(listing_id, about_id)) WHERE resolved_at IS NULL;
-- Only the person's own note of where they went. Nothing here was sent to anybody, and a click is not an answer from a partner.
CREATE TABLE network_handoffs (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  partner    text NOT NULL CHECK (partner IN ('torchforge','infarate','workbridge','learnova','talklift')),
  state      text NOT NULL CHECK (state IN ('taken','declined')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX network_handoffs_user ON network_handoffs(user_id, created_at);
