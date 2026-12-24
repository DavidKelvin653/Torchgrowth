-- Hosting limits, bandwidth and traffic. Daily totals only: no visitor identifiers and no addresses are stored.
CREATE TABLE hosting_limits (
  workspace_id  uuid PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  max_sites     int CHECK (max_sites BETWEEN 0 AND 1000),
  storage_mb    int CHECK (storage_mb BETWEEN 0 AND 10000000),
  bandwidth_mb  int CHECK (bandwidth_mb BETWEEN 0 AND 100000000),
  updated_by    uuid REFERENCES users(id),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE hosting_usage (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  month        date NOT NULL,
  bytes        bigint NOT NULL DEFAULT 0,
  views        bigint NOT NULL DEFAULT 0,
  warned       int NOT NULL DEFAULT 0,
  PRIMARY KEY (workspace_id, month)
);
CREATE TABLE page_traffic (
  page_id uuid NOT NULL REFERENCES site_pages(id) ON DELETE CASCADE,
  day     date NOT NULL,
  source  text NOT NULL CHECK (source IN ('direct','search','social','whatsapp','email','site','other')),
  device  text NOT NULL CHECK (device IN ('mobile','desktop','tablet','other')),
  views   int NOT NULL DEFAULT 0,
  PRIMARY KEY (page_id, day, source, device)
);
ALTER TABLE site_domains ADD COLUMN cert_expires_at timestamptz;
