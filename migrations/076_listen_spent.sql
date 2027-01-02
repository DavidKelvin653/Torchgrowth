-- Listening: hours of work and direct expenses of a mission, kept apart. Nothing is worked out from them.
-- To undo: DROP TABLE listen_spent;
CREATE TABLE listen_spent (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  mission_id   uuid NOT NULL,
  on_day       date NOT NULL,
  minutes      int CHECK (minutes BETWEEN 1 AND 1440),
  amount       bigint CHECK (amount BETWEEN 1 AND 1000000000000),                   -- in kobo, pesewa or cent
  currency     text CHECK (currency IN ('NGN','GHS','KES','ZAR','USD')),
  note         text NOT NULL DEFAULT '' CHECK (length(note) <= 200),
  created_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CHECK ((minutes IS NULL) <> (amount IS NULL)),
  CHECK ((amount IS NULL) = (currency IS NULL)),
  FOREIGN KEY (workspace_id, mission_id) REFERENCES listen_missions(workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX listen_spent_mission ON listen_spent(mission_id, on_day DESC);
