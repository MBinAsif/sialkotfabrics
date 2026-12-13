-- Notifications share event IDs with sync receipts and recovery snapshots.
-- Hide entries without deleting those records or changing workspace revision.
ALTER TABLE events ADD COLUMN IF NOT EXISTS "notificationHidden" BOOLEAN NOT NULL DEFAULT FALSE;
CREATE INDEX IF NOT EXISTS events_visible_notifications
  ON events(workspace, "receivedAt" DESC) WHERE "notificationHidden" = FALSE;
