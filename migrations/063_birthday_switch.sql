-- The owner's standing yes for one birthday greeting, in exactly the words that were shown. No row: every greeting waits for a yes.
CREATE TABLE birthday_switch (
  workspace_id uuid PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  workflow_id  uuid NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
  words_hash   text NOT NULL,
  owner_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at   timestamptz NOT NULL DEFAULT now()
);
-- One greeting a day goes out by the switch. Taken before sending, so a cut-off is never repeated. Kept when the switch goes off and on.
CREATE TABLE birthday_switch_days (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  day          date NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, day)
);
