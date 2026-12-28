-- Guided lessons a person finished. Only a tick for themselves; it gives no permission.
ALTER TABLE user_prefs ADD COLUMN lessons text[] NOT NULL DEFAULT '{}';
