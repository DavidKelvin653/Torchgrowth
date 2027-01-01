-- TorchRise: one morning routine per person, each time it should ring, the phones it may reach, and what came out of it. Briefings themselves are never stored.
-- To undo: DROP TABLE rise_entries, rise_occurrences, rise_devices, rise_routines;
CREATE TABLE rise_routines (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- One per person, whatever studio or brand they are in, so nothing rings twice.
  user_id      uuid NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  active       boolean NOT NULL DEFAULT true,
  days         int[] NOT NULL CHECK (cardinality(days) BETWEEN 1 AND 7 AND days <@ ARRAY[1,2,3,4,5,6,7]),
  wake_at      time NOT NULL,
  evening_at   time,
  timezone     text NOT NULL,
  -- stay: always the time at home. follow: the time where the phone is.
  travel       text NOT NULL DEFAULT 'stay' CHECK (travel IN ('stay','follow')),
  speak        boolean NOT NULL DEFAULT false,
  voice        text CHECK (length(voice) <= 200),
  lang         text NOT NULL DEFAULT 'en-NG' CHECK (length(lang) <= 12),
  rate         numeric(2,1) NOT NULL DEFAULT 1 CHECK (rate BETWEEN 0.5 AND 1.5),
  volume       int NOT NULL DEFAULT 60 CHECK (volume BETWEEN 0 AND 100),
  snooze       int NOT NULL DEFAULT 10 CHECK (snooze BETWEEN 5 AND 30),
  quiet_from   time NOT NULL DEFAULT '22:00',
  quiet_to     time NOT NULL DEFAULT '05:00',
  topics       text[] NOT NULL DEFAULT '{mission,customers,decisions,list,sales,posts,market,step}',
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE rise_occurrences (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  kind         text NOT NULL CHECK (kind IN ('morning','evening','reminder')),
  due_at       timestamptz NOT NULL,
  -- When it rings next: later than due_at after a snooze.
  ring_at      timestamptz NOT NULL,
  text         text CHECK (length(text) <= 300),
  status       text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','snoozed','sent','done','dismissed','missed','cancelled')),
  snoozes      int NOT NULL DEFAULT 0,
  -- phone: a push service took it. page: it rang on an open screen. none: no phone could be reached.
  delivery     text CHECK (delivery IN ('phone','page','none')),
  sent_at      timestamptz,
  answered_at  timestamptz,
  -- What the morning was about, so that the evening asks about the same thing.
  focus        jsonb,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX rise_occurrences_once ON rise_occurrences(user_id, kind, due_at) WHERE kind <> 'reminder' AND status <> 'cancelled';
CREATE INDEX rise_occurrences_due ON rise_occurrences(ring_at) WHERE status IN ('planned','snoozed');
CREATE TABLE rise_devices (
  -- One phone rings per person, the last one that was chosen.
  user_id    uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  endpoint   text NOT NULL UNIQUE,
  p256dh     text NOT NULL,
  auth       text NOT NULL,
  label      text NOT NULL CHECK (length(label) <= 60),
  created_at timestamptz NOT NULL DEFAULT now()
);
-- Only what the person asked to keep: a draft, or what they said in the evening. Never sound, never the whole conversation.
CREATE TABLE rise_entries (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  kind         text NOT NULL CHECK (kind IN ('draft','evening')),
  text         text NOT NULL CHECK (length(text) BETWEEN 1 AND 4000),
  ref          jsonb,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX rise_entries_mine ON rise_entries(user_id, workspace_id, created_at DESC);
