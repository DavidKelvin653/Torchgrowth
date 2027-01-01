-- Shared missions: one launch followed from an approved offer to people who asked to hear about it to paid orders. Results are never stored; they are read from the records each time.
-- To undo: DROP TABLE joint_ideas, joint_access, joint_leads, joint_offers, joint_missions;
CREATE TABLE joint_missions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  launch_id    uuid NOT NULL,
  -- The one person who answers for it.
  owner_id     uuid REFERENCES users(id) ON DELETE SET NULL,
  title        text NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  currency     text NOT NULL,
  timezone     text NOT NULL,
  -- Money in the smallest unit. Baseline: what the product sold in as many days before; empty when the records do not go back that far.
  target       bigint NOT NULL CHECK (target > 0),
  baseline     bigint,
  max_spend    bigint NOT NULL DEFAULT 0 CHECK (max_spend >= 0),
  starts_on    date NOT NULL,
  ends_on      date NOT NULL,
  window_days  int NOT NULL DEFAULT 30 CHECK (window_days BETWEEN 1 AND 90),
  status       text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','paused','ended')),
  pause_reason text CHECK (pause_reason IN ('person','launch','offer_missing','offer_changed','stock','budget')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id),
  CHECK (ends_on > starts_on AND ends_on - starts_on <= 180),
  CHECK ((status = 'paused') = (pause_reason IS NOT NULL)),
  FOREIGN KEY (workspace_id, launch_id) REFERENCES launches(workspace_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX joint_missions_open ON joint_missions(launch_id) WHERE status <> 'ended';
-- A yes to exact prices and costs. When one of them changes, the yes no longer counts.
CREATE TABLE joint_offers (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  mission_id   uuid NOT NULL,
  terms        jsonb NOT NULL,
  max_discount int NOT NULL DEFAULT 0 CHECK (max_discount BETWEEN 0 AND 90),
  min_stock    int NOT NULL DEFAULT 1 CHECK (min_stock >= 0),
  approved_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  approved_at  timestamptz NOT NULL DEFAULT now(),
  withdrawn_at timestamptz,
  FOREIGN KEY (workspace_id, mission_id) REFERENCES joint_missions(workspace_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX joint_offers_live ON joint_offers(mission_id) WHERE withdrawn_at IS NULL;
CREATE TABLE joint_leads (
  mission_id   uuid NOT NULL,
  signup_id    uuid NOT NULL,
  workspace_id uuid NOT NULL,
  contact_id   uuid REFERENCES contacts(id) ON DELETE CASCADE,
  -- added: a new customer record; known: there already was one; blocked: they once asked for no messages, and that stays.
  state        text NOT NULL CHECK (state IN ('added','known','blocked')),
  joined_at    timestamptz NOT NULL,
  PRIMARY KEY (mission_id, signup_id),
  FOREIGN KEY (workspace_id, mission_id) REFERENCES joint_missions(workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX joint_leads_contact ON joint_leads(contact_id);
-- People with the "Own customers" role who may see one mission, without its money.
CREATE TABLE joint_access (
  mission_id   uuid NOT NULL,
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL,
  given_by     uuid REFERENCES users(id) ON DELETE SET NULL,
  given_at     timestamptz NOT NULL DEFAULT now(),
  revoked_at   timestamptz,
  PRIMARY KEY (mission_id, user_id),
  FOREIGN KEY (workspace_id, mission_id) REFERENCES joint_missions(workspace_id, id) ON DELETE CASCADE
);
CREATE TABLE joint_ideas (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  mission_id   uuid NOT NULL,
  user_id      uuid REFERENCES users(id) ON DELETE SET NULL,
  body         text NOT NULL CHECK (length(body) BETWEEN 1 AND 1500),
  done_at      timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, mission_id) REFERENCES joint_missions(workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX joint_ideas_mission ON joint_ideas(mission_id, created_at DESC);
