-- Listening: comparisons of two ways to answer, and when to tell. Your path: a weekly look back. Shared missions: complaints and partner ideas.
-- To undo: DROP TABLE joint_cases, listen_tests; ALTER TABLE listen_missions DROP COLUMN notices, DROP COLUMN urgent_notices, DROP COLUMN quiet_from, DROP COLUMN quiet_to, DROP COLUMN digested_on, DROP COLUMN alerted_at; ALTER TABLE paths DROP COLUMN pace, DROP COLUMN reviewed_at; DELETE FROM path_events WHERE kind='reviewed'; then put the old path_events_kind_check of 065 back.
ALTER TABLE listen_missions
  ADD COLUMN notices        text NOT NULL DEFAULT 'weekly' CHECK (notices IN ('off','daily','weekly')),
  ADD COLUMN urgent_notices boolean NOT NULL DEFAULT false,
  ADD COLUMN quiet_from     int NOT NULL DEFAULT 21 CHECK (quiet_from BETWEEN 0 AND 23),
  ADD COLUMN quiet_to       int NOT NULL DEFAULT 7 CHECK (quiet_to BETWEEN 0 AND 23),
  ADD COLUMN digested_on    date,
  ADD COLUMN alerted_at     timestamptz;
CREATE TABLE listen_tests (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  mission_id   uuid NOT NULL,
  idea         text NOT NULL CHECK (length(btrim(idea)) BETWEEN 1 AND 300),       -- what we expect, said before
  audience     text NOT NULL DEFAULT '' CHECK (length(audience) <= 200),
  a            text NOT NULL CHECK (length(btrim(a)) BETWEEN 1 AND 300),
  b            text NOT NULL CHECK (length(btrim(b)) BETWEEN 1 AND 300),
  link_a       uuid,
  link_b       uuid,
  goal         text NOT NULL,
  days         int NOT NULL CHECK (days BETWEEN 7 AND 60),
  started_at   timestamptz NOT NULL DEFAULT now(),
  ended_at     timestamptz,
  result       jsonb,                                                             -- fixed at the end, with where the numbers came from
  lesson       text CHECK (length(lesson) <= 500),
  created_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  CHECK ((ended_at IS NULL) = (result IS NULL)),
  FOREIGN KEY (workspace_id, mission_id) REFERENCES listen_missions(workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, link_a) REFERENCES tracked_links(workspace_id, id) ON DELETE SET NULL (link_a),
  FOREIGN KEY (workspace_id, link_b) REFERENCES tracked_links(workspace_id, id) ON DELETE SET NULL (link_b)
);
CREATE UNIQUE INDEX listen_tests_one ON listen_tests(mission_id) WHERE ended_at IS NULL;
ALTER TABLE paths ADD COLUMN pace int NOT NULL DEFAULT 1 CHECK (pace IN (1,3,7)), ADD COLUMN reviewed_at timestamptz;
ALTER TABLE path_events DROP CONSTRAINT path_events_kind_check;
ALTER TABLE path_events ADD CONSTRAINT path_events_kind_check CHECK (kind IN ('chosen','done','stuck','moved','skipped','reopened','edited','paused','resumed','left','returned','reviewed'));
CREATE TABLE joint_cases (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  mission_id   uuid NOT NULL,
  ticket_id    uuid UNIQUE REFERENCES support_tickets(id) ON DELETE CASCADE,
  partner_id   uuid REFERENCES partners(id) ON DELETE CASCADE,
  note         text NOT NULL DEFAULT '' CHECK (length(note) <= 700),                -- what a partner offers, also when Partnerships knew them before
  created_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (mission_id, partner_id),
  CHECK ((ticket_id IS NULL) <> (partner_id IS NULL)),
  FOREIGN KEY (workspace_id, mission_id) REFERENCES joint_missions(workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX joint_cases_mission ON joint_cases(mission_id, created_at DESC);
