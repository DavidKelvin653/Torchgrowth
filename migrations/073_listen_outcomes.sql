-- Listening: what a website or app counted for a mission, only for people who agreed, and creators handed to Partnerships.
-- To undo: ALTER TABLE listen_cards DROP COLUMN partner_id; DROP TABLE listen_outcomes, listen_measures;
CREATE TABLE listen_measures (
  mission_id   uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  link_id      uuid,
  goal         text NOT NULL CHECK (length(btrim(goal)) BETWEEN 1 AND 200),   -- said before anything is counted, and never changed
  basis        text NOT NULL CHECK (length(btrim(basis)) BETWEEN 1 AND 300),  -- where people agree to be counted
  window_days  int NOT NULL DEFAULT 7 CHECK (window_days = 7),
  token_hash   text UNIQUE,                                                   -- empty once it was stopped
  no_consent   int NOT NULL DEFAULT 0,                                        -- only how many: nothing else is kept about them
  repeats      int NOT NULL DEFAULT 0,
  heard_at     timestamptz,
  started_at   timestamptz NOT NULL DEFAULT now(),
  stopped_at   timestamptz,
  created_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  UNIQUE (workspace_id, mission_id),
  FOREIGN KEY (workspace_id, mission_id) REFERENCES listen_missions(workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, link_id) REFERENCES tracked_links(workspace_id, id) ON DELETE SET NULL (link_id)
);
CREATE TABLE listen_outcomes (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workspace_id uuid NOT NULL,
  mission_id   uuid NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('visit','success')),
  who          text NOT NULL,                                                 -- a fingerprint of the sender's own random number
  click        bigint NOT NULL DEFAULT 0,                                     -- the visit through the mission's link, 0 when unknown
  happened_at  timestamptz NOT NULL,
  received_at  timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, mission_id) REFERENCES listen_measures(workspace_id, mission_id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX listen_outcomes_visit ON listen_outcomes(mission_id, who, click) WHERE kind='visit';
-- One visit through the link belongs to one person, and one installation succeeds for the first time once.
CREATE UNIQUE INDEX listen_outcomes_click ON listen_outcomes(mission_id, click) WHERE kind='visit' AND click > 0;
CREATE UNIQUE INDEX listen_outcomes_first ON listen_outcomes(mission_id, who) WHERE kind='success';
ALTER TABLE listen_cards ADD COLUMN partner_id uuid REFERENCES partners(id) ON DELETE SET NULL;
