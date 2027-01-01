-- Birthdays of customers: day and month only. The year, and so the age, is never asked or kept.
ALTER TABLE contacts ADD COLUMN birthday text CHECK (birthday ~ '^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$');
CREATE INDEX contacts_birthday_idx ON contacts(workspace_id, birthday) WHERE birthday IS NOT NULL;
