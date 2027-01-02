-- Listening: what people say in places that may be read, one ranked list, and a private draft that a person decides on.
-- To undo: DROP TABLE listen_decisions, listen_drafts, listen_signals, listen_cards, listen_places, listen_missions;
CREATE TABLE listen_missions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  brand        text NOT NULL CHECK (length(btrim(brand)) BETWEEN 1 AND 80),
  objective    text NOT NULL CHECK (length(btrim(objective)) BETWEEN 1 AND 500),
  watch        jsonb NOT NULL,                              -- aliases, competitors, keywords, leave out, audience
  claims       jsonb NOT NULL DEFAULT '[]',                 -- [{text, proof}]: proof empty means not checked
  success      text NOT NULL DEFAULT '' CHECK (length(success) <= 200),
  spend_cap    numeric(14,2) NOT NULL DEFAULT 0 CHECK (spend_cap = 0),   -- advertising stays at nothing until paid work is built and allowed
  keep_days    int NOT NULL DEFAULT 90 CHECK (keep_days BETWEEN 7 AND 365),
  simulated    boolean NOT NULL DEFAULT false,
  state        text NOT NULL DEFAULT 'active' CHECK (state IN ('active','paused','ended')),
  checked_at   timestamptz,
  created_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id)
);
-- A community or site: what a person found out about its rules, and whether Torch could read it.
CREATE TABLE listen_places (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name         text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  replies      text NOT NULL DEFAULT 'unknown' CHECK (replies IN ('unknown','open','help','no')),
  rules_url    text CHECK (length(rules_url) <= 500),
  checked_at   timestamptz,
  checked_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  last_ok      timestamptz,
  last_problem text,
  problem_at   timestamptz,
  UNIQUE (workspace_id, name)
);
CREATE TABLE listen_cards (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  mission_id   uuid NOT NULL,
  title        text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  labels       text[] NOT NULL DEFAULT '{}',
  factors      jsonb NOT NULL,
  score        int NOT NULL CHECK (score BETWEEN 0 AND 100),
  urgent       boolean NOT NULL DEFAULT false,
  state        text NOT NULL DEFAULT 'new' CHECK (state IN ('new','snoozed','kept','left','done')),
  snoozed_to   date,
  owner_id     uuid REFERENCES users(id) ON DELETE SET NULL,
  note         text CHECK (length(note) <= 1000),
  person       text CHECK (length(person) <= 120),
  no_contact   boolean NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id),
  FOREIGN KEY (workspace_id, mission_id) REFERENCES listen_missions(workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX listen_cards_list ON listen_cards(mission_id, state, score DESC);
CREATE TABLE listen_signals (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  mission_id   uuid NOT NULL,
  card_id      uuid NOT NULL,
  place        text NOT NULL,
  external_id  text NOT NULL,                               -- the cleaned address, or the fingerprint of the text
  url          text CHECK (length(url) <= 1000),
  title        text NOT NULL DEFAULT '',
  body         text CHECK (length(body) <= 4000),           -- empty once it was deleted at its source or its time here is over
  kind         text NOT NULL CHECK (kind IN ('post','creator','release','numbers')),
  how          text NOT NULL CHECK (how IN ('pasted','read','bot','simulated')),
  numbers      jsonb,
  labels       text[] NOT NULL DEFAULT '{}',
  similar_to   uuid,
  published_on date,
  seen_at      timestamptz NOT NULL DEFAULT now(),
  wiped_at     timestamptz,
  wiped_why    text,
  UNIQUE (mission_id, external_id),
  FOREIGN KEY (workspace_id, mission_id) REFERENCES listen_missions(workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, card_id) REFERENCES listen_cards(workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX listen_signals_card ON listen_signals(card_id);
CREATE TABLE listen_drafts (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  card_id      uuid NOT NULL,
  version      int NOT NULL,
  body         text NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 6000),
  destination  text NOT NULL CHECK (length(destination) BETWEEN 1 AND 1000),
  account      text NOT NULL CHECK (length(btrim(account)) BETWEEN 1 AND 120),
  post_on      date,
  cost         numeric(14,2) NOT NULL DEFAULT 0 CHECK (cost >= 0),
  hash         text NOT NULL,
  state        text NOT NULL DEFAULT 'draft' CHECK (state IN ('draft','approved','rejected','replaced','posted','unsure')),
  expires_at   timestamptz,
  link         text CHECK (length(link) <= 1000),
  posted_on    date,
  by_model     boolean NOT NULL DEFAULT false,
  created_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (card_id, version), UNIQUE (workspace_id, id),
  CHECK (state <> 'approved' OR expires_at IS NOT NULL),
  FOREIGN KEY (workspace_id, card_id) REFERENCES listen_cards(workspace_id, id) ON DELETE CASCADE
);
-- One answer to one discussion: a second one cannot even be stored.
CREATE UNIQUE INDEX listen_drafts_once ON listen_drafts(card_id) WHERE state IN ('posted','unsure');
CREATE TABLE listen_decisions (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workspace_id uuid NOT NULL,
  draft_id   uuid NOT NULL,
  decision   text NOT NULL CHECK (decision IN ('approved','rejected')),
  hash       text NOT NULL,
  why        text CHECK (length(why) <= 500),
  user_id    uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, draft_id) REFERENCES listen_drafts(workspace_id, id) ON DELETE CASCADE
);
