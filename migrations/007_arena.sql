-- MVP 3 Phase B: Torch Arena persistent conversations.
CREATE TABLE conversations (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  created_by    uuid REFERENCES users(id),
  title         text NOT NULL DEFAULT 'New conversation' CHECK (length(title) <= 120),
  mode          text NOT NULL DEFAULT 'auto' CHECK (mode IN ('auto','direct','team','debate','mission')),
  agent         text CHECK (agent IN ('commander','scout','creative','boost','tracker','publisher','guardian')),
  summary       text,
  summarized_through timestamptz,
  archived_at   timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX conversations_ws ON conversations(workspace_id, archived_at, updated_at DESC);

CREATE TABLE messages (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq              bigserial NOT NULL,
  conversation_id  uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  workspace_id     uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  role             text NOT NULL CHECK (role IN ('user','assistant','system')),
  agent            text,
  content          text NOT NULL DEFAULT '' CHECK (length(content) <= 60000),
  attachments      jsonb NOT NULL DEFAULT '[]',
  tool_events      jsonb NOT NULL DEFAULT '[]',
  route            jsonb,
  status           text NOT NULL DEFAULT 'complete' CHECK (status IN ('streaming','complete','error')),
  error            text,
  model            text,
  provider_label   text,
  input_tokens     int,
  output_tokens    int,
  cost_usd         numeric(14,6),
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX messages_conv ON messages(conversation_id, seq);
