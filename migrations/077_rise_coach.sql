-- TorchRise as a conversation: what somebody wants and promised, what was said if they keep it, their choices, and a check-in during the day.
-- To undo: DROP TABLE rise_turns, rise_tasks, rise_coach; DELETE FROM rise_occurrences WHERE kind='checkin'; ALTER TABLE rise_routines DROP COLUMN checkin_at; then put the old rise_occurrences_kind_check of 067 back.
ALTER TABLE rise_routines ADD COLUMN checkin_at time;
ALTER TABLE rise_occurrences DROP CONSTRAINT rise_occurrences_kind_check;
ALTER TABLE rise_occurrences ADD CONSTRAINT rise_occurrences_kind_check CHECK (kind IN ('morning','checkin','evening','reminder'));
CREATE TABLE rise_coach (
  user_id    uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  -- Off until the person says yes: then their words, goals and briefing may go to the AI model of the business they are in.
  ai         boolean NOT NULL DEFAULT false,
  keep       text NOT NULL DEFAULT 'month' CHECK (keep IN ('off','month','always')),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE rise_tasks (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  kind         text NOT NULL CHECK (kind IN ('goal','task')),
  text         text NOT NULL CHECK (length(btrim(text)) BETWEEN 1 AND 300),
  due_on       date,
  state        text NOT NULL DEFAULT 'open' CHECK (state IN ('open','done','dropped')),
  -- The day it was last asked about, so that nobody is asked twice on one day.
  asked_on     date,
  ended_at     timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CHECK ((state = 'open') = (ended_at IS NULL))
);
CREATE INDEX rise_tasks_mine ON rise_tasks(user_id, workspace_id, state);
-- Words only, never sound, and only while the person keeps their conversations.
CREATE TABLE rise_turns (
  id           bigserial PRIMARY KEY,
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  who          text NOT NULL CHECK (who IN ('you','torch')),
  text         text NOT NULL CHECK (length(text) BETWEEN 1 AND 2000),
  ai           boolean NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX rise_turns_mine ON rise_turns(user_id, workspace_id, id DESC);
