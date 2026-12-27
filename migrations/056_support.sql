-- Questions from a business to the people who run this Torch. Support sees the question, the business name, the email and the page, never the business's data.
CREATE TABLE support_questions (
  id              uuid PRIMARY KEY, -- made by the form, so a double tap counts once
  workspace_id    uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id         uuid REFERENCES users(id) ON DELETE SET NULL,
  page            text CHECK (length(page) <= 80),
  status          text NOT NULL DEFAULT 'open' CHECK (status IN ('open','answered','closed')),
  waiting_since   timestamptz NOT NULL DEFAULT now(),
  due_at          timestamptz, -- only when an answer time was promised
  first_answer_at timestamptz,
  in_time         boolean, -- was the first answer inside the promised time
  told_at         timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id)
);
CREATE INDEX support_questions_open ON support_questions(status, waiting_since);
CREATE TABLE support_messages (
  id           uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  question_id  uuid NOT NULL,
  from_support boolean NOT NULL,
  body         text NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
  at           timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, question_id) REFERENCES support_questions(workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX support_messages_question ON support_messages(question_id, at);
