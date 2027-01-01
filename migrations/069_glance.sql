-- At a glance: the small tiles one person chose. A tile holds what to show and never a copy of it.
-- To undo: DROP TABLE glance_tiles;
CREATE TABLE glance_tiles (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind         text NOT NULL CHECK (kind IN ('morning','business','growth','radar','voice','activity')),
  -- The business it stays with. Empty only for somebody's own career, which belongs to no business.
  workspace_id uuid REFERENCES workspaces(id) ON DELETE CASCADE,
  studio       text CHECK (studio IN ('growth','business')),
  mission_id   uuid REFERENCES joint_missions(id) ON DELETE CASCADE,
  source       text CHECK (source IN ('path','career','market')),
  size         text NOT NULL DEFAULT 'medium' CHECK (size IN ('small','medium','large')),
  privacy      text NOT NULL DEFAULT 'private' CHECK (privacy IN ('private','shown','hidden')),
  place        int NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CHECK ((workspace_id IS NULL) = COALESCE(source = 'career', false)),
  CHECK (CASE kind WHEN 'growth' THEN COALESCE(source IN ('path','career'), false) WHEN 'radar' THEN COALESCE(source IN ('market','career'), false) ELSE source IS NULL END),
  CHECK (mission_id IS NULL OR kind = 'business')
);
CREATE INDEX glance_tiles_user ON glance_tiles(user_id, place);
