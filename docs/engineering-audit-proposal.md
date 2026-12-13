# Stockwell engineering audit and proposed follow-up

Date: 25 November 2026
Scope: targeted response to the verified SKU 212, reference reuse, paid reversal, identity, and balance snapshot findings.

This audit did not connect to production or use production records. Tests use isolated in-memory stores. No migration or historical repair was run.

## Implemented unit safeguards

- `saveProduct` rejects a base UOM change once a product appears in movements, bills, returns, transfers, or stock counts. The product form disables UOM editing in that state.
- `recordTrade` rejects a new or edited bill line whose UOM differs from its product. The bill editor no longer offers an independent line UOM. The posted correction editor also locks that control.
- Backend `validateOperations` checks base UOM edits against the authoritative pre-change store. `prepareSyncChange` uses the same validation, and `server.mutate` locks the workspace row in a database transaction before replaying sync changes.
- `recordReturn` refuses a return when its source bill's known line UOM conflicts with the current product base UOM. The return form displays the source line UOM, warns on mixed or mismatched historical units, and does not silently relabel old quantities.
- Existing mismatched rows remain unchanged. Existing exact bill lines with legacy UOM mismatches may be preserved during correction; new or changed mismatched lines are rejected. There is no implicit piece/yard/gram conversion.

The safeguard is intentionally narrow. Product name, SKU, colour, GSM, packing, and size remain editable. Their effect on historical documents needs the snapshot policy below before implementation.

## Findings and root causes

| Finding | Current cause and affected path | Proposed disposition |
|---|---|---|
| Product UOM changed after transactions | `Product.unit` is editable in `ProductForm`; `saveProduct` previously replaced the product without checking references. Affected `model.ts`, Inventory form, and backend `validateOperations`. | Safeguard implemented; no conversion is assumed. |
| Mixed UOM for one product ID | `Trade.Line.unit` was independently editable in the bill line and correction editor; `recordTrade` did not compare it to the product UOM. Returns use product quantity but did not verify the source line UOM. | Safeguards implemented for new/changed entries; legacy rows remain as recorded. |
| Deleted draft reference reused | `recordTrade` derives `SL`/`PRO` from retained records; deleted allocations were forgotten. | Implemented durable, monotonic per-workspace sales and purchase draft series with retired reservations. Isolated PostgreSQL test deletes and recreates drafts. |
| Official sales/purchase number sequence shared | The local sequence was reconstructed from live bills, with no durable server allocation history. | Implemented transactional shared official counter and unique reservations. Isolated PostgreSQL test interleaves posted sale and purchase and checks accepted-change retry idempotence. |
| Posted bill correction/reversal inventory reconciliation | `correctTrade` computes quantity deltas and appends correction movements; validation replays those movements. Existing regression coverage exercises sales reversals and purchase cost restoration. | Leave stock reversal algorithm unchanged except unit validation on added/changed lines. |
| Paid bill reversal settlement ambiguity | `correctTrade` writes a correction whose financial rows reverse the original paid amount. A void makes the corrected bill total and paid amount zero; this is correct for an erroneous entry but can overstate available cash if money was actually received and retained. Correction logic sometimes converts applied advances/excess into an advance, but there is no required disposition field distinguishing erroneous entry, actual refund, or retained credit. | Implemented the approved explicit disposition: incorrect entry, retained credit, or actual refund; partial refunds retain the balance as party credit. |
| Historical product identity can change | Trades persist product IDs and line price/cost/UOM, while `invoice-preview.tsx`, `sales-view.tsx`, `trade-history-view.tsx`, and historical ledger/report builders in `reports.ts` resolve names, SKU, colour, and GSM through the current product catalog. `ProductForm` allows those fields to change and server validation does not freeze them. Editing product identity can therefore change how an old document is presented. | Implemented line snapshots for name, SKU, colour, GSM, packing, and size plus a labeled legacy catalog fallback. |
| `balanceAfter` unchanged after corrections | `trade-form.tsx` and `return-form.tsx` capture cash/bank snapshots when the original record is saved. Existing payments are immutable in `validateOperations`; `correctTrade` writes dated correction rows and reports compute those separately. The original snapshot is carried on the original record and is not recomputed. This appears intentional for as-recorded cash/bank history, but `payments-view.tsx` uses “after transaction” labels without consistently distinguishing a historical snapshot from a recalculated current balance. | Stored values remain immutable; payment history labels recorded snapshots and dated corrections remain in reports. |

## Approved follow-up implementation (A–D)

### A. Paid bill reversal disposition

Require the operator to select one disposition when reversing a paid posted bill:

1. **Incorrect original entry:** reverse original cash/bank and bill effects, with no refund payment.
2. **Money received and retained as party credit:** reverse bill/stock effects but retain the actual cash/bank receipt; create an explicitly linked customer/supplier advance for the paid amount.
3. **Money actually refunded:** reverse bill/stock effects and create one source-linked negative payment for the amount actually returned, in the original cash/bank account and on the actual refund date.

Persist the disposition, amount, account, date, reason, and links on the correction record. Validate the chosen amount against the original settled amount and ensure a retry cannot create a second refund or advance. A reversal with no cash settlement must not create a cash/bank movement. Partial refunds must leave the remainder classified as retained credit or otherwise explicitly settled. Existing correction records remain readable as legacy “unspecified” records; do not infer their disposition or rewrite their snapshots.

### B. Persistent document numbering

Keep current visual formats: `SL-00001`, `PRO-00001`, `INV-00001`, and `PUR-00001`. Keep one shared official bill sequence across sales and purchases, with type-specific prefixes. Store counters server-side by workspace and series in a new SQL table, and allocate/increment them in the same transaction as the corresponding workspace write. Make reservation idempotent by sync change ID. Use separate monotonic draft series for sales and purchase drafts so deletion does not free a reference. Add database uniqueness for `(workspace, series, sequence_no)` and a reservation registry that retains retired allocations.

Implemented migration schema (applied only to temporary integration databases; not applied to production):

```sql
document_sequences (
  workspace TEXT REFERENCES workspaces(id) ON DELETE CASCADE,
  series TEXT,                 -- official_bill, sales_draft, purchase_draft
  last_value BIGINT NOT NULL,
  PRIMARY KEY (workspace, series)
)

document_number_reservations (
  workspace TEXT REFERENCES workspaces(id) ON DELETE CASCADE,
  series TEXT,
  sequence_no BIGINT,
  prefix TEXT,                 -- INV, PUR, SL, or PRO
  change_id TEXT NOT NULL,
  document_id TEXT NOT NULL,
  state TEXT NOT NULL,         -- reserved, posted, or retired
  PRIMARY KEY (workspace, series, sequence_no),
  UNIQUE (workspace, change_id, document_id)
)
```

Allocation is idempotent by workspace, sync change, and document. The transactional server path increments counters and persists reservations; deleted or posted drafts are retired without decrementing counters. Sales and purchases share the official sequence. Sync returns the authoritative snapshot for the existing client reconciliation path.

The SQL migration seeds counters above the greatest active and archived number, without updating `workspaces.store` or renumbering historical records. Server sync reserves authoritative numbers and returns the accepted workspace snapshot; integration coverage verifies canonical references, deletion retirement, shared numbering, competing devices, and retry behavior. Migration registration is included in `scripts/migrate.ts`.

### C. Historical product identity snapshots

New bill lines snapshot name, SKU, colour, GSM, packing, and size. Invoice preview/PDF, sales history, purchase history, and supplier product ledger prefer saved values. Legacy invoice preview labels catalog fallback. Existing rows are not backfilled.

### D. Balance snapshot presentation

Keep stored `balanceAfter` values immutable and treat them as “as recorded.” Payment history labels identify saved snapshots; dated corrections remain in reports. No snapshot recalculation or migration is performed.

## Affected files

Already changed for unit safeguards:

- `lib/stockwell/model.ts`
- `lib/stockwell/operation-validation.ts`
- `lib/stockwell/operations.ts`
- `components/stockwell/forms/product-form.tsx`
- `components/stockwell/forms/trade-form.tsx`
- `components/stockwell/forms/return-form.tsx`
- `components/stockwell/trade-actions.tsx`
- `tests/p1.cjs`
- `tests/billing-flow.cjs` (fixture corrected to define the product as yard, matching its bill line)

Implemented after approval:

- Settlement disposition: `lib/stockwell/model.ts`, `lib/stockwell/operations.ts`, `lib/stockwell/operation-validation.ts`, `lib/stockwell/workspace.ts`, `lib/stockwell/server.ts`, correction/reversal forms, payment views, ledger/report tests.
- Counters: `lib/stockwell/model.ts`, `lib/stockwell/workspace.ts`, `lib/stockwell/server.ts`, `lib/stockwell/database.ts`, migration SQL, sync client handling, collision recovery tests.
- Identity snapshots and balance labels: `lib/stockwell/model.ts`, invoice preview/PDF, sales and purchase history, reports, trade actions, and presentation tests.

## Migration and compatibility

- UOM safeguards: no schema migration. Existing JSON rows stay byte-for-byte as submitted unless a user makes a separate change.
- Settlement disposition: optional JSON fields keep old rows readable; no SQL migration is needed unless a relational settlement table is chosen. Do not default old reversals to a guessed disposition.
- Counters: requires a SQL migration and a reviewed backfill/seed step. This migration must not update `workspaces.store` or renumber existing documents. Do not deploy until deleted-record inventory and offline client behavior are understood.
- Identity snapshots: optional line JSON fields need no SQL schema migration. No automatic historical backfill.
- Balance snapshot labels: no migration and no snapshot rewrite.

## Acceptance criteria for the follow-up

1. New/edited bills cannot save a line UOM different from the product base UOM through UI, model, API validation, or offline sync.
2. Product base UOM is immutable after any opening, movement, bill, return, transfer, or stock-count history; supported conversions require explicit conversion definitions and tests.
3. Existing mismatched transactions load unchanged, display their recorded UOM, and are never silently converted. Returns that cannot be attributed safely require a review path.
4. Draft number allocation remains unique after deletion, including two devices creating drafts concurrently; official references preserve the shared sequence and prefixes with concurrent posting tests.
5. Each paid reversal explicitly records the approved settlement disposition. Tests prove cash/bank movement occurs exactly once only for an actual refund and that retained credit remains on the correct party ledger.
6. Corrections continue to append auditable delta movements and preserve the current passing stock reconciliation tests.
7. New documents display saved product identity; legacy documents are clearly distinguished from verified historical snapshots.
8. Original `balanceAfter` snapshots remain unchanged; current/as-of reports include subsequent corrections on their action dates.
9. No production data is repaired, deleted, renumbered, or migrated until separately reviewed and approved.

## Verification and remaining deployment work

Unit coverage checks reversal dispositions, partial refunds, identity stability after catalog rename, base UOM controls, and original snapshot stability. The isolated PostgreSQL P1 integration test applies migrations only to temporary test databases, then verifies deleted draft retirement, sale/purchase shared numbering, competing draft allocation, and retry idempotence. The migration has not been run against production. The customer and supplier reversal cases both assert cash movements, while the historical correction case checks cash balances on either side of the correction date and confirms the original snapshot remains unchanged.

## Verification performed

- `npm run typecheck` — passed.
- `npm test` — passed, 366 tests.
- `npm run test:integration` — passed, 34 tests, against a temporary local PostgreSQL cluster.
- Added isolated coverage for base UOM immutability, line UOM enforcement through direct operations and offline sync replay, UI UOM locks, backend operation validation, safe behavior on a known legacy mismatch, and preservation of the original bill balance snapshot after correction.
- No production database connection or modification, production migration, renumbering, or historical data modification was performed. The new migration was exercised only by the isolated temporary PostgreSQL integration harness.
