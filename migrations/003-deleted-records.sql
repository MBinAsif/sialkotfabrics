CREATE TABLE IF NOT EXISTS deleted_records (
  workspace TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  change_id TEXT NOT NULL,
  collection TEXT NOT NULL,
  record_id TEXT NOT NULL,
  record JSONB NOT NULL,
  actor TEXT NOT NULL,
  deleted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY(workspace, change_id, collection, record_id)
);
CREATE INDEX IF NOT EXISTS deleted_records_workspace_deleted ON deleted_records(workspace, deleted_at DESC);
