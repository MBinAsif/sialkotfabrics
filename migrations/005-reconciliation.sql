CREATE TABLE IF NOT EXISTS reconciliation_runs (
  id TEXT PRIMARY KEY,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ,
  business_date DATE NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running','passed','issues','failed')),
  checked_count INTEGER NOT NULL DEFAULT 0,
  issue_count INTEGER NOT NULL DEFAULT 0,
  error TEXT
);
CREATE TABLE IF NOT EXISTS reconciliation_results (
  run_id TEXT NOT NULL REFERENCES reconciliation_runs(id) ON DELETE CASCADE,
  workspace TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  result JSONB NOT NULL,
  PRIMARY KEY (run_id, workspace)
);
CREATE INDEX IF NOT EXISTS reconciliation_runs_started ON reconciliation_runs(started_at DESC);
