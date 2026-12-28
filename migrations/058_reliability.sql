-- Backups, problems, alerts and the status page. All of it is about the installation, never about one business.
CREATE TABLE backups (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  started_at   timestamptz NOT NULL DEFAULT now(),
  finished_at  timestamptz,
  status       text NOT NULL DEFAULT 'running' CHECK (status IN ('running','ok','failed')),
  file_name    text,
  bytes        bigint,
  sha256       text,
  row_count    bigint,
  file_count   int,
  lost_files   int, -- files Torch knows of that the worker could not read
  restored     boolean NOT NULL DEFAULT false, -- put back into an empty database and compared, row by row
  restore_note text,
  here         boolean NOT NULL DEFAULT false, -- the file is still on this server
  away         boolean NOT NULL DEFAULT false, -- a copy is in the outside storage
  away_note    text,
  scratch_db   text,
  problem      text
);
CREATE INDEX backups_recent ON backups(started_at DESC);
CREATE UNIQUE INDEX backups_one_at_a_time ON backups(status) WHERE status = 'running';
CREATE TABLE app_errors (
  id        text PRIMARY KEY, -- the same problem counts up instead of filling the list
  place     text NOT NULL,
  message   text NOT NULL,    -- without names, numbers or addresses
  seen      int NOT NULL DEFAULT 1,
  first_at  timestamptz NOT NULL DEFAULT now(),
  last_at   timestamptz NOT NULL DEFAULT now(),
  told_at   timestamptz,
  fixed_at  timestamptz
);
CREATE TABLE alerts (
  key      text PRIMARY KEY,
  message  text NOT NULL,
  open     boolean NOT NULL DEFAULT true,
  since    timestamptz NOT NULL DEFAULT now(),
  told_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE alert_devices (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint   text NOT NULL UNIQUE,
  p256dh     text NOT NULL,
  auth       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_ok_at timestamptz
);
CREATE TABLE health_days (
  day  date NOT NULL,
  part text NOT NULL CHECK (part IN ('app','work','files')),
  ok   int NOT NULL DEFAULT 0,
  bad  int NOT NULL DEFAULT 0,
  PRIMARY KEY (day, part)
);
CREATE TABLE incidents (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message    text NOT NULL CHECK (length(message) BETWEEN 5 AND 500),
  started_at timestamptz NOT NULL DEFAULT now(),
  solved_at  timestamptz,
  solution   text CHECK (length(solution) <= 500)
);
