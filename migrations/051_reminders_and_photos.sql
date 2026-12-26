-- The owner may let Torch send booking reminders by itself. Off until the owner switches it on.
ALTER TABLE work_settings ADD COLUMN book_remind boolean NOT NULL DEFAULT false;
-- Only reminders prepared after this moment go out by themselves.
ALTER TABLE work_settings ADD COLUMN remind_since timestamptz;

-- Photos of one item, in the order the business chose. The first one goes with an offer.
CREATE TABLE item_photos (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  product_id   uuid NOT NULL,
  asset_id     uuid NOT NULL,
  position     int NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (product_id, asset_id),
  FOREIGN KEY (workspace_id, product_id) REFERENCES products(workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, asset_id) REFERENCES assets(workspace_id, id) ON DELETE CASCADE
);

-- A reminder is checked against its booking again when it is sent.
ALTER TABLE outbound_messages ADD COLUMN booking_id uuid REFERENCES bookings(id) ON DELETE SET NULL;
-- A photo is its own message. It goes out only after the text it belongs to.
ALTER TABLE outbound_messages ADD COLUMN photo_asset_id uuid REFERENCES assets(id) ON DELETE CASCADE;
ALTER TABLE outbound_messages ADD COLUMN photo_for uuid REFERENCES outbound_messages(id) ON DELETE CASCADE;
ALTER TABLE outbound_messages ADD CHECK ((photo_asset_id IS NULL) = (photo_for IS NULL));
CREATE INDEX outbound_photos ON outbound_messages(photo_for) WHERE photo_for IS NOT NULL;
