-- Multi-page websites. A site's pages are ordinary site_pages, so versions, forms, submissions and A/B tests are shared.
-- Publishing stores an immutable release: the look, the menu and the exact version of every page.
CREATE TABLE sites (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  slug         text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{2,40}$'),
  name         text NOT NULL CHECK (length(name) BETWEEN 2 AND 80),
  settings     jsonb NOT NULL,
  live_release int,
  created_by   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id)
);
CREATE TABLE site_releases (
  site_id      uuid NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  release      int NOT NULL,
  data         jsonb NOT NULL,
  note         text CHECK (length(note) <= 200),
  published_by uuid REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (site_id, release)
);
ALTER TABLE site_pages
  ADD COLUMN site_id uuid,
  ADD COLUMN path text CHECK (path ~ '^([a-z0-9][a-z0-9-]{0,40})?$'),
  ADD COLUMN in_menu boolean NOT NULL DEFAULT true,
  ADD COLUMN position int NOT NULL DEFAULT 0,
  -- Taken out of the website but kept, so earlier releases can be restored and answers are not lost.
  ADD COLUMN removed_at timestamptz,
  ADD CONSTRAINT site_pages_site FOREIGN KEY (workspace_id, site_id) REFERENCES sites(workspace_id, id) ON DELETE CASCADE,
  ADD CONSTRAINT site_pages_place CHECK ((site_id IS NULL) = (path IS NULL));
CREATE UNIQUE INDEX site_pages_path ON site_pages(site_id, path) WHERE removed_at IS NULL;
