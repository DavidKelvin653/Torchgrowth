-- Groups with posts and meetings in the member network, and skills that another member looked at. Each part has its own switch, off at first.
-- To undo: ALTER TABLE network_reports DROP COLUMN group_id, DROP COLUMN event_id, DROP COLUMN post_id (its index network_reports_once goes with them, make that of 070 again); DROP TABLE network_reviews, network_reviewers, network_goers, network_events, network_posts, network_group_members, network_groups; UPDATE system_settings SET value = value - 'groups' - 'events' - 'reviews' WHERE key='network';
CREATE TABLE network_groups (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  about       text NOT NULL CHECK (length(btrim(about)) BETWEEN 1 AND 800),
  rules       text NOT NULL DEFAULT '' CHECK (length(rules) <= 800),
  ask         boolean NOT NULL DEFAULT true,                  -- does the leader say yes to each new person
  state       text NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting','open','refused','suspended','closed')),
  held        text[] NOT NULL DEFAULT '{}',
  decided_why text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
-- Who leads is never stored twice: the founder, and after them whoever has been in it longest.
CREATE TABLE network_group_members (
  group_id  uuid NOT NULL REFERENCES network_groups(id) ON DELETE CASCADE,
  member_id uuid NOT NULL REFERENCES network_members(id) ON DELETE CASCADE,
  state     text NOT NULL CHECK (state IN ('asked','in','out')),   -- out: the leader said no or removed them, and that stays
  founder   boolean NOT NULL DEFAULT false,
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (group_id, member_id)
);
CREATE INDEX network_group_members_member ON network_group_members(member_id);
CREATE TABLE network_posts (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id   uuid NOT NULL REFERENCES network_groups(id) ON DELETE CASCADE,
  member_id  uuid NOT NULL REFERENCES network_members(id) ON DELETE CASCADE,
  body       text NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 2000),
  hidden_at  timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX network_posts_group ON network_posts(group_id, created_at DESC);
CREATE TABLE network_events (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id    uuid NOT NULL REFERENCES network_groups(id) ON DELETE CASCADE,
  member_id   uuid NOT NULL REFERENCES network_members(id) ON DELETE CASCADE,
  title       text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 120),
  body        text NOT NULL DEFAULT '' CHECK (length(body) <= 2000),
  starts_at   timestamptz NOT NULL,
  place       text NOT NULL DEFAULT '' CHECK (length(place) <= 120),
  cost        text NOT NULL DEFAULT '' CHECK (length(cost) <= 160),
  how         text NOT NULL DEFAULT '' CHECK (length(how) <= 500),       -- the address or link: only for people who said they come
  seats       int CHECK (seats BETWEEN 2 AND 500),
  state       text NOT NULL CHECK (state IN ('waiting','open','refused','suspended','cancelled')),
  held        text[] NOT NULL DEFAULT '{}',
  decided_why text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX network_events_group ON network_events(group_id, starts_at);
CREATE TABLE network_goers (
  event_id  uuid NOT NULL REFERENCES network_events(id) ON DELETE CASCADE,
  member_id uuid NOT NULL REFERENCES network_members(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (event_id, member_id)
);
CREATE TABLE network_reviewers (
  member_id  uuid PRIMARY KEY REFERENCES network_members(id) ON DELETE CASCADE,
  skills     text[] NOT NULL CHECK (cardinality(skills) BETWEEN 1 AND 20),
  why        text NOT NULL CHECK (length(btrim(why)) BETWEEN 1 AND 1000),
  state      text NOT NULL DEFAULT 'offered' CHECK (state IN ('offered','active','refused','stopped')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE network_reviews (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id   uuid NOT NULL REFERENCES network_members(id) ON DELETE CASCADE,
  skill       text NOT NULL CHECK (length(btrim(skill)) BETWEEN 1 AND 60),
  proof       text NOT NULL CHECK (length(btrim(proof)) BETWEEN 1 AND 2000),   -- only for reviewers of this skill
  state       text NOT NULL DEFAULT 'asked' CHECK (state IN ('asked','yes','no','revoked','withdrawn')),
  reviewer_id uuid REFERENCES network_members(id) ON DELETE SET NULL,
  not_by      uuid REFERENCES network_members(id) ON DELETE SET NULL,          -- after an objection somebody else looks
  looked      text CHECK (length(btrim(looked)) BETWEEN 3 AND 300),            -- what was looked at; others read it
  why         text CHECK (length(why) <= 500),
  decided_at  timestamptz,
  ends_on     date,
  objection   text CHECK (length(objection) <= 1000),
  settled     text CHECK (length(settled) <= 500),
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (reviewer_id IS NULL OR reviewer_id <> member_id),
  CHECK (state <> 'yes' OR (looked IS NOT NULL AND decided_at IS NOT NULL AND ends_on IS NOT NULL))
);
CREATE UNIQUE INDEX network_reviews_asked ON network_reviews(member_id, lower(skill)) WHERE state='asked';
ALTER TABLE network_reports ADD COLUMN group_id uuid REFERENCES network_groups(id) ON DELETE SET NULL, ADD COLUMN event_id uuid REFERENCES network_events(id) ON DELETE SET NULL, ADD COLUMN post_id uuid REFERENCES network_posts(id) ON DELETE SET NULL;
DROP INDEX network_reports_once;
CREATE UNIQUE INDEX network_reports_once ON network_reports(by_id, COALESCE(post_id, event_id, group_id, listing_id, about_id)) WHERE resolved_at IS NULL;
