CREATE TABLE IF NOT EXISTS document_sequences (
  workspace TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  series TEXT NOT NULL CHECK (series IN ('official_bill','sales_draft','purchase_draft')),
  last_value BIGINT NOT NULL CHECK (last_value >= 0),
  PRIMARY KEY (workspace, series)
);
CREATE TABLE IF NOT EXISTS document_number_reservations (
  workspace TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  series TEXT NOT NULL CHECK (series IN ('official_bill','sales_draft','purchase_draft')),
  sequence_no BIGINT NOT NULL CHECK (sequence_no > 0),
  prefix TEXT NOT NULL CHECK (prefix IN ('INV','PUR','SL','PRO')),
  change_id TEXT NOT NULL,
  document_id TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('reserved','posted','retired')),
  PRIMARY KEY (workspace, series, sequence_no),
  UNIQUE (workspace, change_id, document_id)
);

-- Seed counters only; preserve all workspace JSON and existing document references.
WITH docs AS (
  SELECT w.id AS workspace, d.prefix, d.n
  FROM workspaces w
  CROSS JOIN LATERAL jsonb_array_elements(
    (CASE WHEN jsonb_typeof(w.store::jsonb->'invoices') = 'array' THEN w.store::jsonb->'invoices' ELSE '[]'::jsonb END) ||
    (CASE WHEN jsonb_typeof(w.store::jsonb->'purchases') = 'array' THEN w.store::jsonb->'purchases' ELSE '[]'::jsonb END)
  ) item
  CROSS JOIN LATERAL (SELECT substring(item->>'number' from '^(INV|PUR|SL|PRO)-([0-9]+)$') AS prefix, substring(item->>'number' from '^(?:INV|PUR|SL|PRO)-([0-9]+)$')::bigint AS n) d
  WHERE d.n IS NOT NULL
  UNION ALL
  SELECT dr.workspace, d.prefix, d.n
  FROM deleted_records dr
  CROSS JOIN LATERAL (SELECT substring(dr.record->>'number' from '^(INV|PUR|SL|PRO)-([0-9]+)$') AS prefix, substring(dr.record->>'number' from '^(?:INV|PUR|SL|PRO)-([0-9]+)$')::bigint AS n) d
  WHERE dr.collection IN ('invoices','purchases') AND d.n IS NOT NULL
), maxima AS (
  SELECT workspace, CASE WHEN prefix IN ('INV','PUR') THEN 'official_bill' WHEN prefix='SL' THEN 'sales_draft' ELSE 'purchase_draft' END AS series, max(n) AS n
  FROM docs GROUP BY workspace, series
)
INSERT INTO document_sequences(workspace,series,last_value)
SELECT workspace,series,n FROM maxima
ON CONFLICT(workspace,series) DO UPDATE SET last_value=GREATEST(document_sequences.last_value,EXCLUDED.last_value);
