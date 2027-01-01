-- The studio a person asked Torch to open next time. Empty: ask after each sign-in. Only read while the two studios are switched on.
-- To undo: ALTER TABLE user_prefs DROP COLUMN studio; DELETE FROM system_settings WHERE key='studios';
ALTER TABLE user_prefs ADD COLUMN studio text CHECK (studio IN ('growth','business'));
