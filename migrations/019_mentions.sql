-- @Mention Engine: the structured mentions a user message carried (type + id + label), for display and audit.
ALTER TABLE messages ADD COLUMN mentions jsonb NOT NULL DEFAULT '[]';
