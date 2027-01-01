-- Careers: one person's own job search and professional record. It belongs to the person, never to a business: no table here has a workspace.
-- To undo: DROP TABLE career_awards, career_tasks, career_shares, career_practice, career_people, career_drafts, career_cvs, career_events, career_jobs, career_skills, career_items, careers; ALTER TABLE rise_routines ALTER COLUMN topics SET DEFAULT '{mission,customers,decisions,list,sales,posts,market,step}'; UPDATE rise_routines SET topics=array_remove(topics,'career');
CREATE TABLE careers (
  user_id     uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  goal        text NOT NULL CHECK (goal IN ('work','influence','clients','authority','explore')),
  role        text CHECK (length(role) <= 120),
  role_key    text CHECK (length(role_key) <= 40),
  place       text CHECK (length(place) <= 120),
  mode        text NOT NULL DEFAULT 'any' CHECK (mode IN ('any','remote','hybrid','onsite')),
  minutes     int NOT NULL DEFAULT 30 CHECK (minutes BETWEEN 10 AND 240),
  profile     jsonb NOT NULL DEFAULT '{}' CHECK (pg_column_size(profile) < 20000),
  plan_days   int NOT NULL DEFAULT 90 CHECK (plan_days IN (60,90,120,180)),
  started_on  date NOT NULL DEFAULT CURRENT_DATE,
  skipped     int[] NOT NULL DEFAULT '{}',
  review      text CHECK (length(review) <= 2000),
  reviewed_at timestamptz,
  paused      boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
-- What the person did. Nothing unconfirmed leaves Torch.
CREATE TABLE career_items (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES careers(user_id) ON DELETE CASCADE,
  kind         text NOT NULL CHECK (kind IN ('project','work','education','certificate','volunteering')),
  title        text NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
  org          text CHECK (length(org) <= 160),
  from_month   text CHECK (from_month ~ '^\d{4}-\d{2}$'),
  to_month     text CHECK (to_month ~ '^\d{4}-\d{2}$'),
  problem      text CHECK (length(problem) <= 2000),
  did          text CHECK (length(did) <= 4000),
  proof        text CHECK (length(proof) <= 2000),
  hard         text CHECK (length(hard) <= 2000),
  improve      text CHECK (length(improve) <= 2000),
  tools        text[] NOT NULL DEFAULT '{}',
  link         text CHECK (length(link) <= 500),
  source       text NOT NULL DEFAULT 'typed' CHECK (source IN ('typed','pasted','link')),
  cleared      boolean NOT NULL DEFAULT false,
  confirmed_at timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, id)
);
-- Only what the person says, or a piece of work they attached. Nobody here can verify a skill, so there is no such state.
CREATE TABLE career_skills (
  user_id    uuid NOT NULL REFERENCES careers(user_id) ON DELETE CASCADE,
  name       text NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  level      text NOT NULL CHECK (level IN ('learning','can')),
  item_id    uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (user_id, item_id) REFERENCES career_items(user_id, id) ON DELETE SET NULL (item_id)
);
CREATE UNIQUE INDEX career_skills_one ON career_skills(user_id, lower(name));
CREATE TABLE career_jobs (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES careers(user_id) ON DELETE CASCADE,
  kind       text NOT NULL DEFAULT 'job' CHECK (kind IN ('job','internship','scholarship','freelance','mentoring')),
  title      text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  org        text CHECK (length(org) <= 200),
  place      text CHECK (length(place) <= 200),
  mode       text CHECK (mode IN ('remote','hybrid','onsite')),
  pay        text CHECK (length(pay) <= 200),
  eligible   text CHECK (length(eligible) <= 500),
  link       text CHECK (length(link) <= 1000),
  body       text CHECK (length(body) <= 20000),
  closes_on  date,
  closed_at  timestamptz,
  checked_at timestamptz,
  stage      text NOT NULL DEFAULT 'saved' CHECK (stage IN ('saved','preparing','applied','interview','offer','accepted','declined','rejected','withdrawn')),
  next_on    date,
  notes      text CHECK (length(notes) <= 4000),
  letter     text CHECK (length(letter) <= 8000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, id)
);
CREATE INDEX career_jobs_check ON career_jobs(checked_at) WHERE link IS NOT NULL AND closed_at IS NULL;
-- Only ever added to. An application counts as sent only with the person's own word for when and how.
CREATE TABLE career_events (
  id         bigserial PRIMARY KEY,
  user_id    uuid NOT NULL,
  job_id     uuid NOT NULL,
  stage      text NOT NULL,
  on_date    date NOT NULL,
  note       text CHECK (length(note) <= 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (stage <> 'applied' OR length(btrim(COALESCE(note,''))) > 0),
  FOREIGN KEY (user_id, job_id) REFERENCES career_jobs(user_id, id) ON DELETE CASCADE
);
CREATE TABLE career_cvs (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES careers(user_id) ON DELETE CASCADE,
  job_id     uuid,
  name       text NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  content    jsonb NOT NULL CHECK (pg_column_size(content) < 200000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (user_id, job_id) REFERENCES career_jobs(user_id, id) ON DELETE SET NULL (job_id)
);
CREATE TABLE career_drafts (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES careers(user_id) ON DELETE CASCADE,
  item_id    uuid,
  kind       text NOT NULL CHECK (kind IN ('story','demo','article','question')),
  body       text NOT NULL CHECK (length(body) BETWEEN 1 AND 8000),
  plan_on    date,
  posted_on  date,
  post_link  text CHECK (length(post_link) <= 1000),
  learned    text CHECK (length(learned) <= 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (user_id, item_id) REFERENCES career_items(user_id, id) ON DELETE SET NULL (item_id)
);
CREATE TABLE career_people (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES careers(user_id) ON DELETE CASCADE,
  name       text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  kind       text NOT NULL CHECK (kind IN ('recruiter','manager','founder','peer','community','mentor')),
  org        text CHECK (length(org) <= 160),
  why        text CHECK (length(why) <= 500),
  link       text CHECK (length(link) <= 500),
  stage      text NOT NULL DEFAULT 'planned' CHECK (stage IN ('planned','written','replied','talked','closed')),
  next_on    date,
  message    text CHECK (length(message) <= 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE career_practice (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES careers(user_id) ON DELETE CASCADE,
  job_id     uuid,
  question   text NOT NULL CHECK (length(question) <= 500),
  kind       text NOT NULL,
  answer     text NOT NULL CHECK (length(answer) <= 6000),
  spoken     boolean NOT NULL DEFAULT false,
  feedback   jsonb NOT NULL,
  coach      text CHECK (length(coach) <= 6000),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (user_id, job_id) REFERENCES career_jobs(user_id, id) ON DELETE SET NULL (job_id)
);
-- A permission to read, kept apart from the record. The link itself is never stored.
CREATE TABLE career_shares (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES careers(user_id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  recipient  text NOT NULL CHECK (length(recipient) BETWEEN 1 AND 120),
  fields     text[] NOT NULL,
  items      uuid[] NOT NULL DEFAULT '{}',
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  opened     int NOT NULL DEFAULT 0,
  opened_at  timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE career_tasks (
  user_id uuid NOT NULL REFERENCES careers(user_id) ON DELETE CASCADE,
  on_date date NOT NULL,
  key     text NOT NULL CHECK (length(key) <= 80),
  state   text NOT NULL CHECK (state IN ('done','later')),
  PRIMARY KEY (user_id, on_date, key)
);
-- Coaching credits. Not money, and never turned into money. A lot is issued once per person, programme and event; each use names its lot.
CREATE TABLE career_awards (
  id         bigserial PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('issue','spend','return')),
  programme  text NOT NULL,
  rule       int NOT NULL,
  event      text NOT NULL,
  credits    int NOT NULL,
  lot        bigint REFERENCES career_awards(id) ON DELETE CASCADE,
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind='issue') = (lot IS NULL)), CHECK (CASE kind WHEN 'spend' THEN credits < 0 ELSE credits > 0 END)
);
CREATE UNIQUE INDEX career_awards_once ON career_awards(user_id, programme, event) WHERE kind='issue';
CREATE UNIQUE INDEX career_awards_use ON career_awards(user_id, kind, event) WHERE kind<>'issue';
CREATE INDEX ON career_items(user_id); CREATE INDEX ON career_jobs(user_id); CREATE INDEX ON career_events(job_id); CREATE INDEX ON career_cvs(user_id);
CREATE INDEX ON career_drafts(user_id); CREATE INDEX ON career_people(user_id); CREATE INDEX ON career_practice(user_id); CREATE INDEX ON career_shares(user_id);
ALTER TABLE rise_routines ALTER COLUMN topics SET DEFAULT '{mission,customers,decisions,list,sales,posts,market,step,career}';
UPDATE rise_routines SET topics = topics || '{career}' WHERE NOT 'career' = ANY(topics);
