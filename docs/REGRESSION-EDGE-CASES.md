# Stockwell edge cases and regression coverage

This guide records edge cases and regression checks added across attachment handling, cheque history, product reporting, stock aging, recovery points, inventory locations, hidden modules, and report printing. See the [sync conflict matrix](SYNC-CONFLICT-EDGE-CASES.md) for broader offline sync scenarios.

## Attachments

| # | Scenario | Expected behavior | Test |
|---|---|---|---|
| 1 | Queue a file offline, then reconnect under a different workspace and account. | Skip the upload and retain the local file. | [Offline attachment tests](../tests/attachments-offline.cjs) |
| 2 | Request a signed upload URL for the key of an attachment already saved on an expense. | Reject the replacement and return no upload URL. A request with a fresh attachment ID can still succeed. | [Workspace integration test](../tests/workspace.test.ts) |
| 3 | Save a record with an uploaded file, then lose the save response. | Preserve the file because the record may already reference it. | [Offline attachment tests](../tests/attachments-offline.cjs) |
| 4 | Retry under another account in the same workspace. | Skip the upload. | [Offline attachment tests](../tests/attachments-offline.cjs) |
| 5 | Retry under the same account in a different workspace. | Skip the upload. | [Offline attachment tests](../tests/attachments-offline.cjs) |
| 6 | Retry a legacy queue entry with no workspace or account ID. | Keep the queue entry and file on the device. The user can reattach the file in the intended workspace. | [Offline attachment tests](../tests/attachments-offline.cjs) |
| 7 | Request an upload URL with an actor ID that differs from the signed-in account. | Reject the request with HTTP 403, even for a fresh attachment ID. | [Workspace integration assertion](../tests/workspace.test.ts) |

## Forwarded cheques and backups

| # | Scenario | Expected behavior | Test |
|---|---|---|---|
| 8 | Rename a supplier who received a forwarded cheque. | Save the rename using the supplier's stable ID. Preserve the recipient name recorded on the historical cheque. | [Supplier validation test](../tests/p1.cjs) |
| 9 | Open Backup Settings after clearing development records. | Show the development cleanup snapshot with a download control in the recovery list. | [Backup UI test](../tests/backup.cjs) |
| 10 | Export after the workspace has more audit events than the normal snapshot limit. | Owner backup includes all server events, and the Excel Audit sheet contains every event. | [Workspace integration test](../tests/workspace-p1.test.ts), [workbook test](../tests/backup.cjs) |

## Report print preview

| Scenario | Expected behavior | Regression coverage |
|---|---|---|
| Print a report filtered by date, contact, category, product, or location; switch report type while a filter selection remains in component state. | The preview labels date bounds, applied filters, and the report summary, so stale category/contact/product/location selections are not misrepresented; no active optional filters are shown as “None.” | `tests/record-selectors.cjs` |
| A report value contains HTML markup, or the browser blocks the preview popup. | Escape values before writing preview HTML and tell the user to allow pop-ups when opening the preview fails. | `tests/record-selectors.cjs` |
| Print current inventory or stock aging with a date range selected. | Label current inventory as a current stock snapshot. Show only the end date for stock aging, using today's business date when the end date is blank. | `tests/record-selectors.cjs` |

## Expense date policy

| Scenario | Expected behavior | Regression coverage |
|---|---|---|
| A member records an expense today, two days ago, three days ago, or in the future. | Allow today and the prior two Karachi calendar dates; reject older and future dates. | `tests/p1.cjs` |
| An owner records an expense earlier than the member window. | Allow valid past dates, but still reject future dates and closed periods. | `tests/p1.cjs` |
| A valid offline expense syncs after it falls outside the member window. | Preserve the pending entry and require owner review; do not silently discard it. | `tests/p1.cjs`, `tests/workspace-p1.test.ts` |
| The device clock is slightly behind and submits a future-dated expense. | Reject it using the server time boundary. | `tests/p1.cjs` |

## Walk-in customer linking

| Scenario | Expected behavior | Regression coverage |
|---|---|---|
| A new walk-in bill has a phone number matching exactly one saved customer's normalized phone. | Link the bill to that customer. | `tests/p1.cjs` |
| Names match without a phone, or the customer has no identifying details. | Create a separate customer record; never merge by name alone. | `tests/p1.cjs` |
| A phone number matches more than one customer. | Reject automatic linking and require an explicit customer selection. | `tests/p1.cjs` |
| A historical walk-in bill needs linking. | Require owner review, a selected or uniquely matched customer, and a reason while retaining the bill and payment history. | `tests/p1.cjs`, `tests/workspace-p1.test.ts` |

## Physical stock counts

| Scenario | Expected behavior | Regression coverage |
|---|---|---|
| Start a count with inventory present. | Snapshot the current quantity for every active product, then allow the draft to be posted once. | `tests/p1.cjs` — inventory stock count lifecycle |
| Post an incomplete, negative, stale, or over-precision counted quantity. | Reject it without changing stock; require a fresh count after intervening stock movement. | `tests/p1.cjs` — invalid and stale count quantities |
| Post a count with a variance or zero variance. | Apply only the exact variance as a stock movement; zero variance creates no movement. | `tests/p1.cjs` — exact variance and zero-variance cases |
| Forge count movements, edit count history, or write the count from another module. | Reject the write; posted history and its generated movements must agree. | `tests/p1.cjs` — forged movement and module ownership |
| Start a count with no active products. | Reject the empty count. | `tests/p1.cjs` — active product and precision guards |

## Inactive products and cheque reporting

| Scenario | Expected behavior | Regression coverage |
|---|---|---|
| Mark a product inactive, then browse inventory. | Keep the item visible with an Inactive badge and allow an explicit inactive filter; exclude it from normal stock-status filters and new bill lines. | `tests/record-selectors.cjs` — inactive product filter; `tests/p1.cjs` — inactive product bill validation |
| Stock exceeds a product’s optional maximum. | Label it Above maximum and include it in the dedicated inventory filter; a product without a maximum is not flagged. | `tests/record-selectors.cjs` — maximum-stock filter |
| A customer cheque is pending or its expected date passes. | Keep the amount due in the customer ledger and historical receivables until a clearance event is recorded. | `tests/p1.cjs` — expected cheque date and historical settlement dates |

## Product reporting and stock aging

| # | Scenario | Expected behavior | Test |
|---|---|---|---|
| 10 | Report on an invoice with discounts and a partial return. | Deduct invoice discounts and the returned quantity, revenue, and cost when calculating net sales and gross profit. | [Report tests](../tests/record-selectors.cjs) |
| 11 | A purchase has three units at 40 and one unit at 80 for the same product. | Show 50 as the latest period cost, weighted by quantity. | [Report tests](../tests/record-selectors.cjs) |
| 12 | Run stock aging after the oldest receipt is fully consumed, with another receipt arriving after the cutoff. | Exclude receipts after the cutoff and calculate age from the oldest receipt still contributing stock. | [Report tests](../tests/record-selectors.cjs) |
| 13 | Apply an invoice discount of 30 to products whose line amounts after discounts are 80 and 40. | Allocate 20 and 10 in invoice discount respectively, leaving product sales of 60 and 30. | [Report tests](../tests/record-selectors.cjs) |
| 14 | Return a taxed sale in a later reporting period. | Record the return in its own period. A refund of 110 including 10% sales tax reduces revenue by 100. | [Report tests](../tests/record-selectors.cjs) |
| 15 | Select a period with no purchases after a prior purchase at a weighted cost of 50. | Show 50 for both prior and latest period cost, zero cost change, and “No purchase in period.” | [Report tests](../tests/record-selectors.cjs) |
| 16 | Sell three units from a four-unit receipt, then restock two units. | Show three units at the cutoff and use the original receipt date for age. Stock aging assumes the oldest receipts are consumed first. | [Report tests](../tests/record-selectors.cjs) |

## Running the checks

- `npm test` runs the unit and component checks.
- `npm run test:integration` runs the workspace API checks against isolated local PostgreSQL test databases.

The file retry and lost-response checks simulate browser storage and network behavior. The signed upload checks exercise the API response without uploading files to live object storage.

## Follow-up audit fixes

| Scenario | Expected behavior | Regression coverage |
|---|---|---|
| Two offline return-number backfills choose the same sequence number. | Keep the authoritative server number and allocate the next free number to the rebased local return. | `tests/sync-edge-cases.cjs` |
| A legacy refund note references the same product and date more than once. | Resolve each reference to a different matching return in stable creation order. | `tests/record-selectors.cjs` |
| A historical stock-aging cutoff is before a later product cost change or purchase. | Value stock using purchase costs recorded by the cutoff, not the current product cost or later purchases. | `tests/record-selectors.cjs` |
| Several tabs enqueue or acknowledge offline attachments at once. | Serialize queue mutations where the browser supports Web Locks, and serialize same-tab mutations in the fallback. | `tests/attachments-offline.cjs` |
| A signed attachment PUT URL is replayed after the first upload. | The upload includes the signed `If-None-Match: *` condition so the same key cannot be overwritten. | `tests/workspace.test.ts`, `tests/attachments-offline.cjs` |
| Distinct vouchers have the same number and identical date, contact, and method. | Keep each source transaction in its own register row; a payment linked to its originating bill stays with that bill. | `tests/billing-flow.cjs` |

Historical stock value uses weighted purchase cost through the selected cutoff; opening stock without purchase history falls back to the product's cost. Browser queue mutations in browsers without Web Locks are serialized only within the current tab.

Historical verification at the cheque regression checkpoint: 314 unit tests passed, 31 integration tests passed, and `npm run typecheck` passed. The unit suite also asserted that a pending cheque remains on the customer ledger until clearance, including historical receivables snapshots.

Employee setup coverage: owner-only employee profile and holiday records validate required fields, nonnegative two-decimal salary references, unique machine IDs, valid dates, and unique holiday dates. Members receive empty private collections; their sync cannot erase owner records, and spoofed Employees module access is rejected. Employees cannot be deleted so historical references remain stable; deactivate them instead. Payroll calculations and attendance processing remain out of scope.

Historical verification at the employee setup checkpoint: 315 unit tests passed, 32 integration tests passed, and `npm run typecheck` passed. The integration suite includes employee privacy, module access, and member-sync preservation.

Complete attachment backup coverage: ZIP round-trip preserves binary bytes, rejects path traversal and corrupt content, and recovery validation requires attachment descriptors to match uploaded expense/purchase files. The attachment API rejects malformed restore keys and denies team-member restore attempts before accessing object storage. Full ZIP restore verifies file hashes, refuses to overwrite differing objects, and uploads missing objects before applying workspace records.

Historical verification at the complete ZIP backup checkpoint: 320 unit tests passed, 32 integration tests passed, `npm run typecheck` passed, and `npm run build` completed through its Webpack fallback. The initial Turbopack build hit a sandbox process/port permission error. Integration tests cover malformed owner restore requests and reject member restore attempts before object storage access; object-storage I/O itself was not exercised against a live bucket.

## Location-scoped inventory regression cases

| Scenario | Expected behavior | Regression coverage |
|---|---|---|
| Legacy store has no location IDs. | Normalize all historic stock and bill lines into Main Store without changing aggregate quantities. | `tests/p1.cjs` |
| A sale requests more units than one location holds while aggregate stock is sufficient. | Reject the sale at that location; retain aggregate stock for reports and other callers. | `tests/p1.cjs`, `tests/billing-flow.cjs` |
| The same product was sold from multiple locations and is returned. | Require a source location, cap quantity at that location's remaining bill quantity, and calculate return value from that location's lines. | `tests/p1.cjs`, `tests/billing-flow.cjs` |
| A purchase has already been partially returned, including repeated product/location lines. | Keep the original purchase selectable while any product/location quantity remains, and reject an over-return at the model boundary. | `tests/p1.cjs`, `tests/billing-flow.cjs` |
| A transfer uses one location twice, an inactive/missing location, malformed date, nonpositive/overprecision quantity, or insufficient source stock. | Reject the transfer without adding either movement. | `tests/p1.cjs` |
| A transfer posts successfully. | Add one immutable transfer and equal opposite movements in one sync change; preserve aggregate stock. | `tests/p1.cjs`, `tests/workspace-p1.test.ts` |
| A client omits or changes one linked transfer movement, deletes transfer history, or writes from another module. | Reject the change; transfer history is append-only and both movements are required. | `tests/p1.cjs`, `tests/workspace-p1.test.ts` |
| A client tries to deactivate or delete a location that still has stock, product defaults, or a draft count. | Reject the change and retain location references in history. | `tests/p1.cjs` |
| Inventory valuation, movement ledger, product performance, or stock aging is filtered to one location. | Calculate stock, value, running balance, purchases, sales, returns, and receipt age from that location while All locations keeps aggregate behavior. | `tests/record-selectors.cjs` |
| A product has per-location low/maximum thresholds, or no override for a selected location. | Use the location override when configured, otherwise fall back to the product-wide threshold; reject a maximum below the effective low threshold; keep status filters and report values aligned. | `tests/p1.cjs`, `tests/record-selectors.cjs`, `tests/billing-flow.cjs` |
| Editing a product's variant parent would make a multi-product cycle. | Reject the update while allowing self-contained acyclic variant chains. | `tests/p1.cjs` |

## Hidden reusable employee setup

| Scenario | Expected behavior | Regression coverage |
|---|---|---|
| Open the Employees hash route, click an employee audit event, or inspect desktop/mobile navigation. | Employees stays out of the UI and redirects to Dashboard; employee records and owner-only backend validation remain intact, and the setup component remains importable from its reusable file. Other modules remain visible. | `tests/billing-flow.cjs`, `tests/p1.cjs`, `tests/workspace-p1.test.ts` |
| An offline transfer uses a stock snapshot older than another accepted transfer. | Return a revision conflict and leave current source/destination balances unchanged. | `tests/workspace-p1.test.ts` |

Latest audit verification (20 November 2026): 338 unit tests passed, 33 integration tests passed, `npm run typecheck`, `npm run lint`, `git diff --check`, and `npm run build` passed. Turbopack still fails in this sandbox while trying to bind its instrumentation port; the configured build script retries with Webpack.
