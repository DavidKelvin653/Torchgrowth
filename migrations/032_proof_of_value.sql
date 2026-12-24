-- Proof of value: which messages were follow-ups (decided when the message is written, so later edits cannot change history),
-- and Money Finder items a person put aside for a while.
ALTER TABLE outbound_messages ADD COLUMN follow_up text CHECK (follow_up IN ('overdue','late_reply','quiet_lead'));
CREATE INDEX outbound_follow_ups ON outbound_messages(workspace_id, sent_at) WHERE follow_up IS NOT NULL;
CREATE TABLE finder_hidden (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  key          text NOT NULL CHECK (length(key) <= 200),
  until        timestamptz NOT NULL,
  hidden_by    uuid REFERENCES users(id) ON DELETE SET NULL,
  PRIMARY KEY (workspace_id, key)
);
