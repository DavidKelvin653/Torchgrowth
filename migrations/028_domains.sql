-- Custom domains for websites. A domain serves a site only after its DNS proves ownership.
CREATE TABLE site_domains (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  uuid NOT NULL,
  site_id       uuid NOT NULL,
  hostname      text NOT NULL CHECK (hostname = lower(hostname) AND length(hostname) BETWEEN 4 AND 253),
  token         text NOT NULL,
  -- pending: DNS record not seen yet · verified: ownership proven · active: also answers over https · lost: record disappeared
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','verified','active','lost')),
  is_primary    boolean NOT NULL DEFAULT false,
  detail        text,
  missing_since timestamptz,
  unreachable_since timestamptz,
  checked_at    timestamptz,
  verified_at   timestamptz,
  created_by    uuid REFERENCES users(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, site_id) REFERENCES sites(workspace_id, id) ON DELETE CASCADE,
  UNIQUE (site_id, hostname)
);
-- Anyone may ask for a name; only one site can hold it once ownership is proven.
CREATE UNIQUE INDEX site_domains_held ON site_domains(hostname) WHERE status IN ('verified','active');
CREATE UNIQUE INDEX site_domains_primary ON site_domains(site_id) WHERE is_primary;
CREATE INDEX site_domains_host ON site_domains(hostname);
