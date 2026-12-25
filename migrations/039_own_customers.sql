-- A role that sees only the chats given to it. It ranks below viewer and is refused everywhere that does not name it.
ALTER TABLE workspace_members DROP CONSTRAINT workspace_members_role_check, ADD CONSTRAINT workspace_members_role_check CHECK (role IN ('owner','manager','editor','viewer','staff'));
ALTER TABLE workspace_invites DROP CONSTRAINT workspace_invites_role_check, ADD CONSTRAINT workspace_invites_role_check CHECK (role IN ('manager','editor','viewer','staff'));
CREATE INDEX inbox_threads_person ON inbox_threads(workspace_id, assigned_to);
