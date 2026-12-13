# Sync conflict edge cases

This matrix defines the safety requirements for syncing independent queued changes while another change needs review. A queued `Change` contains a full store snapshot, so syncing a later snapshot as-is can accidentally include edits from an earlier blocked change. Any implementation must derive and validate each sendable change against an explicit baseline; it must never post an unfiltered full snapshot.

## Required invariants

1. Never discard or silently rewrite a queued change. Keep its ID, actor, module, action, timestamp, and original payload available until accepted or explicitly dropped after export.
2. Only post a change whose diff excludes every unresolved change and whose resulting store passes the normal server validation for that module.
3. Treat one business transaction as indivisible: invoice/purchase, generated stock movements, related customer or supplier, and payment effects travel together. Likewise, return/refund/stock effects, cheque event/payment changes, vouchers/journals, corrections, and their ledger effects must not be split.
4. Preserve per-record three-way merge behavior. Never choose a winner automatically when both server and device changed one record differently.
5. Preserve order for dependent changes. A later change may pass a blocked change only when its isolated effects do not depend on that blocked change and it remains valid against the authoritative server state.
6. Keep audit identity and idempotency. Each accepted event ID is applied once, in the order actually committed; revision advances only for accepted changes.
7. A conflict must settle into a stable review state. Polling, focus, reconnect, and retries must not repeat an unchanged failing merge indefinitely.

## Edge case matrix

| Case | Example / trigger | Safe behavior |
|---|---|---|
| Revision race, no data overlap | Another device commits between snapshot fetch and POST | Fetch the latest snapshot, rebase, retry with bounded backoff. |
| Same record changed on both devices | Both edit one product, customer, account, payment, or closing differently | Keep that change blocked for review; do not select local/server automatically. |
| Same record already matches | Server independently reaches exactly the queued value | Treat that record as already applied; accept only if the full transaction is valid/idempotent. |
| Independent later addition | First change edits customer A; later change adds customer B | Isolate B's delta, validate against latest server state, and allow it to sync while A remains blocked. |
| Later snapshot carries blocked edits | Later snapshot contains A's local edit plus B's addition | Strip A's unresolved delta before posting; post B only. Never submit the raw later snapshot. |
| Later edit depends on blocked addition | First adds a customer; later creates an invoice/payment referencing that new customer | Keep dependent change blocked with its prerequisite. |
| Later edit depends on blocked product | First adds/edits a product; later posts a bill using it | Keep bill and its generated movement/payment effects blocked together. |
| Later edit depends on blocked bill | First posts a bill; later records its payment, return, correction, or cheque action | Keep the dependent workflow blocked until the bill is resolved. |
| Independent records, shared collection | Two changes affect different customers in the same `customers` array | Merge by record ID and allow both if validation passes. |
| Shared record, distinct fields | Two devices edit different fields of one product/customer | Current merge is record-level; keep for review unless field-level merge is explicitly designed and validated. |
| Shared global list | Both add distinct categories/units/account heads or partner names | Merge only if uniqueness and account/journal invariants remain valid; otherwise review. |
| Concurrent deletion vs update | Server deletes a record while device edits it, or vice versa | Keep affected change for review; no resurrection or deletion by guess. |
| Deletion/addition ID reuse | One side removes an ID and the other creates a different record with that ID | Treat as conflict; IDs are immutable identities. |
| Append-only history overlap | Both devices add separate invoices, expenses, movements, payments, returns, or audit histories | Merge by unique ID and preserve both, then validate references and totals. |
| Duplicate bill reference | Independent offline invoices/purchases choose the same number | Renumber only the local transaction and its linked movement references; keep server references fixed. |
| Duplicate event ID | Server accepted a POST but response was lost; client retries | Server deduplicates by event ID; acknowledge without applying twice. |
| Multiple blocked changes | Two or more queued changes each conflict with server state | Track each blocked change and its dependent descendants; continue syncing only proven-independent changes. |
| A blocked change becomes mergeable | Server state later changes so the overlap disappears or matches local | Re-evaluate on explicit retry/review or a bounded refresh; then rebase and sync safely. |
| A previously independent change becomes invalid | Another device consumes stock, closes a period, changes account heads, or affects a bill balance before submission | Server rejects it; preserve it and its dependents, refresh, reclassify, and show the exact reason. |
| Stock invariant | Two individually valid sales would together make stock negative | Server serialization decides; accepted transaction stays, rejected transaction remains queued for review. Never split movement from its bill. |
| Balance/payment invariant | Concurrent payments/returns alter the remaining bill balance | Revalidate each isolated transaction against the current balance; do not auto-adjust amounts. |
| Closed-period invariant | Another device closes a date before an offline expense, bill, voucher, or movement syncs | Preserve and block that transaction for owner review; do not move its date. |
| Late offline expense policy | Staff change ages past allowed window during conflict handling | Keep original actor/time/data; require existing owner approval path. Do not let rebase refresh its creation time. |
| Permission revoked | Member loses module access while changes are queued | Stop sending that member's changes, preserve them, and explain owner permission review. |
| Actor/session changed | Queue belongs to another user or workspace | Do not send; retain/export the queue and require the original actor/workspace. |
| Legacy cache lacks `baseStore` | Cannot distinguish missing local record from device deletion | Auto-recover only provable additions; hold ambiguous changes for review. |
| Migration changes normalized shape | Old defaults appear as differences | Normalize/migrate before diffing; do not classify schema defaults as user edits. |
| Tabs edit concurrently | Another same-origin tab appends/rebases while sync is in flight | Use cache lock and compare current queue identity before acknowledging; retain newly queued work. |
| Two devices sync at once | Both submit against same revision | Database lock and revision checks choose commit order; loser fetches/rebases, never overwrites. |
| User edits during recovery | Queue changes while latest snapshot is being fetched | Abort stale recovery result; keep both local changes and restart from current cache. |
| Network drops before server commit | Request never reaches server | Keep queue and retry on reconnect. |
| Network drops after server commit | Server accepted but client saw timeout | Retry same event ID; dedupe then acknowledge. |
| Server response omits accepted ID or revision | Client cannot prove acknowledgement | Do not remove the queue item; fetch authoritative state and reconcile by ID. |
| Unknown 409 reason / older deployment | Server response lacks conflict classification | Fetch once and attempt safe rebase; if it fails, stop and mark for review rather than looping. |
| Non-conflict rejection (400/403/validation) | Invalid module, date, permission, or business invariant | Do not classify as a revision race. Preserve item, surface reason, and allow only relevant review action. |
| Queue head blocked while later independent item syncs | Out-of-order accepted events change revision sequence | Keep stable event IDs and explicit dependencies; remove only the accepted ID and recompute remaining baselines from confirmed server state. |
| Queue exports during partial sync | Some items accepted while others remain | Export exact remaining blocked/pending items plus original context; never export an ambiguous merged snapshot as if it were original. |
| User chooses drop | Owner explicitly discards one blocked change | Download a recovery copy first; drop only that item and descendants that cannot replay; retain independent items. |
| Browser reload / cache quota | Device restarts while partial sync/review is pending | Persist all queue and conflict metadata atomically before acknowledgement; preserve recoverability. |
| UI reports synced while unresolved work exists | Some independent items sent, one remains blocked | Show remaining count and blocked reason; never show “All changes saved” until every queued item is accepted. |

## Release checks

- A test fixture for every row above, including full-snapshot contamination and dependencies across business transaction collections.
- Property-style invariant: every outgoing isolated change, applied to the server baseline, changes only records attributable to its own dependency group.
- Simulated lost responses, concurrent revisions, retries, reloads, and two-tab queue updates.
- UI checks for partial success: accepted count, blocked count/reason, stable retry behavior, export, merge/review, and explicit drop.
- Confirm audit entries and event IDs correspond exactly to accepted isolated changes.
