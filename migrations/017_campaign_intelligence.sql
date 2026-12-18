-- MVP 4 Phase H: campaign intelligence. Typed conversions, campaign identifiers, click ids, multi-touch journeys, costs.
ALTER TABLE campaigns ADD COLUMN ref text;
UPDATE campaigns SET ref = 'c' || substr(replace(id::text, '-', ''), 1, 9) WHERE ref IS NULL;
ALTER TABLE campaigns ALTER COLUMN ref SET DEFAULT 'c' || substr(md5(random()::text), 1, 9);
ALTER TABLE campaigns ALTER COLUMN ref SET NOT NULL;
CREATE UNIQUE INDEX campaigns_ref_uq ON campaigns(ref);

ALTER TABLE tracked_links ADD COLUMN campaign_id uuid REFERENCES campaigns(id) ON DELETE SET NULL;
ALTER TABLE tracked_links ADD COLUMN append_click_id boolean NOT NULL DEFAULT false;
-- Opaque per-click token passed to the destination (?tg_click=…) only when the owner turned it on for that link.
ALTER TABLE link_clicks ADD COLUMN click_token text;
CREATE UNIQUE INDEX link_clicks_token_uq ON link_clicks(click_token) WHERE click_token IS NOT NULL;

ALTER TABLE conversions ADD COLUMN event_type text NOT NULL DEFAULT 'purchase'
  CHECK (event_type IN ('registration','app_download','trial','purchase','subscription','lead','other'));
ALTER TABLE conversions ADD COLUMN campaign_id uuid REFERENCES campaigns(id) ON DELETE SET NULL;
-- How the conversion was tied to Torch: a click id or link code reported with it (verified), entered by the owner, or nothing.
ALTER TABLE conversions ADD COLUMN attribution_basis text NOT NULL DEFAULT 'none'
  CHECK (attribution_basis IN ('click_id','link_code','owner_entered','none'));
UPDATE conversions SET attribution_basis = CASE WHEN link_id IS NULL THEN 'none' WHEN source='owner_entered' THEN 'owner_entered' ELSE 'link_code' END;

CREATE TABLE conversion_touches (
  conversion_id uuid NOT NULL REFERENCES conversions(id) ON DELETE CASCADE,
  position      int  NOT NULL CHECK (position BETWEEN 0 AND 19),
  link_id       uuid NOT NULL REFERENCES tracked_links(id) ON DELETE CASCADE,
  touched_at    timestamptz NOT NULL,
  verified      boolean NOT NULL,       -- true when matched to a recorded click (click id)
  PRIMARY KEY (conversion_id, position)
);

CREATE TABLE campaign_costs (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  campaign_id  uuid REFERENCES campaigns(id) ON DELETE CASCADE,
  launch_id    uuid REFERENCES launches(id) ON DELETE CASCADE,
  kind         text NOT NULL CHECK (kind IN ('ad_spend','production','tools','other')),
  amount       numeric(14,2) NOT NULL CHECK (amount >= 0),
  currency     text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  incurred_on  date NOT NULL,
  note         text CHECK (length(note) <= 200),
  entered_by   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CHECK ((campaign_id IS NULL) <> (launch_id IS NULL))
);
CREATE INDEX campaign_costs_ws_idx ON campaign_costs(workspace_id, incurred_on);
