# Progress summary for the last two goals

Date: 25 November 2026; repository state rechecked 30 November 2026

Final application candidate after settlement-status follow-up: `ad3f7cdc8b9048496161027aa3d86e5653a358bc` on `codex/stockwell-release-candidate`. It preserves the numbering fix `c4eaac099fc60b16a4c8f9383af2e5d610a03b33` and original application commit `6dec19eb16de2120d8c830887e39fd86c09bd8d9`. At the 25 November check, pushing had failed because GitHub could not be resolved. A 30 November repository audit now finds squash commit `a1adf5732faf538f11f379b2c81aaaf6e16374d` in `origin/main` history; its application tree matches the candidate, with only five documentation files differing. Therefore the candidate application code is now present in the tracked remote branch. This does not prove it is deployed: the live report still exhibits the previous Trial Balance behavior. The working tree also contains additional uncommitted accounting/report fixes and is not an immutable release candidate.

This note summarizes work completed for the credit refund reconciliation goal and the Stockwell engineering audit goal. It reflects the current repository state, including the follow-up fixes made after verification.

## Goal 1: Credit settlement and advance reconciliation

The payment model now attributes refunds to explicit credit sources, including invoice credit, advances, and eligible account-level credit. It supports partial refunds and combinations of sources while checking each source’s remaining balance. Refund submission is idempotent, and pending cheques reserve credit until cleared, bounced, or cancelled. Customer and supplier workflows use the same source-aware rules.

The supplied Sialkot Fabrics figures are represented in isolated tests. The fixture checks the PKR 200 retained credit, two PKR 100 refunds, the PKR 800 advance, and two additional PKR 200 refunds. Historical vouchers CPV-0034 and CPV-0035 remain separate records and are not assigned automatically. Their source requires business confirmation.

A read-only reconciliation report can inspect an exported workspace backup, calculate source availability at payment timestamps, and flag ambiguous or excessive refunds. The proposal and script do not connect to a database or modify payment history.

## Goal 2: Stockwell engineering audit

The audit covered the verified unit, numbering, paid reversal, product identity, and balance snapshot findings.

- Product base UOM changes are rejected after inventory or transaction history exists. New bill lines and returns are checked against the product’s base UOM. Known historical mismatches remain recorded and are not converted.
- Draft numbers use durable per-workspace sales and purchase counters. Sales and purchases share the official numeric sequence while retaining `INV` and `PUR` prefixes. The server reserves numbers transactionally, retires deleted draft numbers, and returns the canonical workspace snapshot to sync clients.
- Paid bill reversal requires an explicit operator choice: incorrect original entry, retained party credit, or actual refund. Partial refunds classify the remainder as retained credit. Refund and advance records link back to the correction.
- New posted bill lines snapshot product name, SKU, colour, GSM, packing, and size. Invoice and history views use saved identity. Legacy invoice previews identify catalog fallback.
- Payment history labels stored balances as recorded snapshots. Dated correction entries remain in financial reporting.

The document-numbering migration seeds counters using active and archived references without rewriting historical workspace JSON. It is registered in the migration runner and has been exercised by the integration harness against temporary test databases only. It has not been run against production.

The follow-up review caught and fixed three additional gaps. Newly created stock movements now receive the server-assigned bill reference. Paid reversal no longer preselects a disposition. Snapshot fields that are intentionally empty do not fall back to changed catalog values.

The latest refund regression pass fixed four further issues: multi-source refunds had duplicated the full cash/bank movement per source; pending advance refund cheques reduced settled contact credit too early; source-less legacy refunds could leave advances over-available; and signed opening credit was rejected or missing as a selectable source. Refund settlements now split proportionally in cents, pending cheques reserve only availability, and legacy CPV-0034/CPV-0035 remain unassigned while limiting later advance use to the remaining account credit. Signed opening balances can be partially or fully refunded and applied to bills. Contact and payment screens distinguish pending reserved credit while the settled ledger remains unchanged. A local PostgreSQL race test verifies that only one competing refund against the same source is accepted and an event retry does not duplicate it.

The read-only reconciliation script carries forward prior unique source proposals as hypothetical state, so each later voucher is assessed against source availability at its exact payment time. The isolated fixture now uses the production record IDs and exact `createdAt`/`postedAt` timestamps supplied in the read-only chronology evidence for customer 444 demo. It reproduces INV-00058/RTN-00019, CPV-0032/0033, INV-00059/RTN-00020, the PKR 800 credit transfer/advance, and CPV-0034/0035. It excludes the separate same-name supplier. Report checks show INV-00058 credit available at PKR 200 then PKR 100 immediately before CPV-0032/0033 and zero afterward; the advance is PKR 800 before CPV-0034, with PKR 600–800 as the possible range before CPV-0035 because CPV-0034 is unresolved. CPV-0032/0033 receive review-only proposals against INV-00058. CPV-0034/0035 are marked ambiguous with no proposed assignment; their note naming the already-settled INV-00058 is a review reason, and the report does not silently consume the advance. The fixture's aggregate checks are gross sales PKR 2,400, returns PKR 1,000, net sales PKR 1,400, cash refunds PKR 600, net cash receipts PKR 1,800, and remaining customer credit PKR 400. Its input remains unchanged.

This is a production-record-derived isolated fixture, not a test against a complete restored production backup. The supplied database rows and corroborating screenshots are the chronology evidence; no matching workspace backup was supplied. No production database was contacted, and no historical production transaction was changed.

The client screenshot's module error was traced to payment form submission inheriting the currently active screen module. Payment actions now submit under `Payments`; access to contact credit adjustment is gated by Payments permission. Server validation rejects account-level refunds submitted through Customers, Suppliers, Billing, Purchases, Sales, or refund-only Returns & Damage. It still accepts a refund tied to the matching return in Returns & Damage and paid-bill correction refunds in their appropriate modules. Customer and supplier workflows have UI and server-boundary regression coverage; authorization checks remain enforced.

The migration helper was corrected after the reported SSL failure: it now chooses `DATABASE_MIGRATION_URL` first, prefers `DATABASE_URL_UNPOOLED` only when it is a distinct endpoint, and preserves `DATABASE_URL` TLS options when both URLs target the same host and port. This matches the attached local config, whose two URLs share an endpoint but specify different SSL modes. Regression assertions cover distinct-endpoint selection, same-endpoint TLS preservation, and the explicit migration override; no migration was run against the configured application database.

The follow-up payment-status check confirms the UI derives a bill's payment label from its live remaining balance for both customer invoices and supplier purchases. The bill action modal now shows the same `Paid`/`Partial`/`Unpaid` state as lists, contact history, dashboard, filters, and invoice preview, while drafts and voided bills retain their own labels. Regression coverage settles a customer invoice and supplier purchase in full and checks both `Paid` status filtering paths.

## Verification

- `npm run typecheck` passed.
- `pnpm test` passed: 376 tests, 0 failures, including full settlement of customer and supplier bills and shared payment-status surfaces.
- `STOCKWELL_TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55443/postgres pnpm test:integration` passed: 40 tests, 0 failures against a disposable local PostgreSQL 18 cluster. This includes the customer and supplier profile refund server-boundary tests, migration 004 active/archive seeding, missing-counter Demo recovery, stale Sialkot recovery, independent draft sequences, and reservation transaction rollback. The prior 37-test result is superseded.
- `pnpm lint` exited successfully with one existing `next(no-assign-module-variable)` warning at `tests/p1.cjs:103`.
- The final application candidate `ad3f7cd…` passed `pnpm typecheck`, `pnpm lint`, and `pnpm build` via its configured Webpack fallback. Turbopack's default build failed because sandbox policy denied the local port binding; the fallback compiled, typechecked, generated all static pages, and exited 0.
- `git diff --check` passed before both candidate commits; `git diff --cached --check` passed before the first candidate commit. This documentation update is kept separate so the frozen application candidate stays identifiable.

## Regression evidence detail

The pre-fix calculations were reproduced by reverting each calculation in isolation while leaving the regression assertions in place:

| Defect | Before-fix result | Current regression assertion |
|---|---|---|
| Multi-source refund duplicates financial movement | PKR 150 refund yielded PKR 300 cash movement; expected PKR 150. | `tests/p1.cjs`, `multi-source refund rows total the settlement and preserve proportional cents`: refund-row cash sum is `-150`; the 3-source test requires customer cash/bank `-150` and supplier cash/bank `+150`, including cent rounding residual conservation. |
| Pending advance cheque reduces settled credit | Settled customer/supplier liability fell to PKR 500; expected PKR 800. | `pending advance refund reservation remains distinct...`: settled balance `-800`, available `500`, reserved `300`, cash unchanged; report row shows `500`; clearance changes settled balance to `-500`; bounce/cancel restore available credit to `800`. |
| Opening credit absent from refund sources | Mixed opening/direct credit exposed PKR 10 instead of PKR 510; a refund against opening-only credit was rejected for lack of source. | Opening credit tests assert partial and full refund source `{accountBalance:true}`, application to a bill, mixed source amounts `[10, 140]`, and pending reservation leaving settled balance unchanged. |
| Legacy unallocated refunds leave advance over-available | The legacy fixture exposed PKR 800 of advance instead of the PKR 400 remaining after PKR 400 of source-less refunds. | `full settlement fixture...` retains CPV-0034/0035 as account-level rows without `refundSources`; available advance is `400`, cash is `1800`, and contact balance is `-400`. No note-based attribution is written. |
| Reconciliation report did not preserve ambiguous historical chronology | Without the supplied record timestamps, CPV-0034/0035 could be considered against advance credit despite both notes naming the already-settled INV-00058. | `read-only reconciliation uses the verified 444 Demo production timestamps...`: CPV-0032/0033 propose invoice credit `100` each for review; CPV-0034/0035 are ambiguous with empty attribution and an invoice-note conflict reason; later advance availability is a `600–800` range; source-less input remains unchanged. |

Idempotency review: `PaymentForm` routes refunds through the common submit handler; `workspace-app.tsx` sets a synchronous save lock before invoking the form action and disables the clicked submit button until the awaited commit settles. The server accepts a retried event ID once, while source validation and revision checks reject a competing distinct event if it would exceed source credit. `tests/workspace-p1.test.ts` races two distinct refunds against one source, asserts one accepted request and one persisted refund, then retries the accepted event and asserts the count remains one. This covers UI double-submit prevention, distinct-request contention, and same-event replay separately.

## Final numbering follow-up

Rechecking the frozen source against the supplied production baseline exposed a gap: the previous allocator initialized a missing counter at 1 and only incremented stale counters, without comparing them to existing active or archived document references. Migration 004 seeds records present when it runs, but the deployed baseline predates that migration and does not maintain its sequence tables. The Demo Store's observed valid references with no counters are therefore consistent with documents or imported workspace data being written after the seed by the older app. Available production evidence does not establish the individual document creation/import timestamps, so this is a supported mechanism and likely explanation rather than a proven per-record timeline.

The server now reconciles each sequence against active references, `deleted_records`, and existing reservations in the allocation transaction. The existing `SELECT ... FOR UPDATE` on the workspace serializes the high-water scan, counter advance, reservation insert, and workspace update. This fixes both absent counters and stale counters without changing historical references or adding a migration. Tests demonstrate Demo continuation at INV-00005/PUR-00006, rollback of a failed reservation without advancing a counter, Sialkot continuation above an archived PUR-00064 reference at INV-00065, shared official sales/purchase numbering, and separate sales/purchase draft streams that retain retired/archive reservations.

The fresh production custom-format dump at `/tmp/stockwell-production-20261125-164611.dump` is checksum/archive-list verified but remains in temporary container storage and has not been restored. It is not complete disaster-recovery proof; attachments and cluster-wide roles are outside its established coverage. The active production app remains `4adf9eb…`; no production migration, counter edit, deploy, or historical refund change occurred in this engineering pass.

No production connection or migration was attempted, and no historical records were modified, deleted, renumbered, or repaired. Historical refund attribution remains a separate manual review decision.

## Main files

- `lib/stockwell/model.ts`, `operations.ts`, and `operation-validation.ts` implement unit, refund source, reversal settlement, and snapshot rules.
- `lib/stockwell/server.ts`, `scripts/migrate.ts`, and `migrations/004-document-numbering.sql` implement persistent numbering and canonical sync references.
- Stockwell forms, invoice preview/PDF, history views, and reports present the new rules.
- `tests/p1.cjs`, `tests/billing-flow.cjs`, and `tests/workspace-p1.test.ts` cover the behaviors described above.
- `docs/credit-refund-reconciliation-proposal.md` describes read-only historical reconciliation. `docs/engineering-audit-proposal.md` records findings, implementation details, acceptance criteria, and migration implications.
