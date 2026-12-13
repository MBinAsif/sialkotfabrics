# Historical credit refund reconciliation proposal

This is a review proposal only. It does not assign historical payment sources, change payment rows, or create cash or bank movements. Use the read only [report generator](../scripts/report-unallocated-refunds.ts) with a local JSON backup to calculate source balances from actual saved timestamps and IDs:

```sh
pnpm exec tsx scripts/report-unallocated-refunds.ts /path/to/workspace-backup.json /path/to/refund-review.json
```

The generator writes one row for each negative account level payment without source attribution. It reports the payment ID, voucher, contact, candidate sources and their timestamped availability, hypothetical source balances, aggregate contact balance before and after the recorded payment, and unchanged cash/bank totals. It never connects to the database. A unique candidate is marked `review`; multiple possible sources are marked `ambiguous`; insufficient balances are marked for manual review. Notes are displayed as references only and never determine attribution.

## Sialkot Fabrics scenario to review

The supplied figures establish PKR 200 of retained credit on INV-00058 and PKR 800 transferred from INV-00059 to an unlinked advance. They also establish four separate cash refund records totaling PKR 600. They do not, by themselves, establish the source allocation for every payment. In particular, CPV-0034 and CPV-0035 must remain unassigned until the client confirms whether those payments were valid and which source funded them.

| Voucher | Amount | Candidate source from supplied facts | Review status |
|---|---:|---|---|
| CPV-0032 | PKR 100 | INV-00058 retained credit, if PKR 200 was still available at its timestamp | Verify source balance and payment ID in the report |
| CPV-0033 | PKR 100 | INV-00058 remaining credit, if CPV-0032 consumed the first PKR 100 | Verify ordering and source balance in the report |
| CPV-0034 | PKR 200 | The PKR 800 advance is a possible source after the INV-00059 transfer; its note says INV-00058 | Ambiguous; obtain business confirmation |
| CPV-0035 | PKR 200 | The advance may have PKR 600 left if CPV-0034 was confirmed against it | Ambiguous; obtain business confirmation |

If CPV-0032 and CPV-0033 are confirmed against INV-00058, that invoice’s source credit would move from PKR 200 to PKR 100 and then zero. If CPV-0034 and CPV-0035 are separately confirmed against the INV-00059 advance, the advance would move from PKR 800 to PKR 600 and then PKR 400. These are conditional illustrations, not automatic recommendations.

The automated regression fixture now supplies that chronology with synthetic timestamps and confirms those four source candidates in sequence. Each proposal remains marked `review`; the input payments stay source-less, cash/bank totals remain unchanged, and the resulting report shows the advance moving from PKR 800 through PKR 600 to PKR 400. This validates the report’s ordering logic against the supplied narrative. It does not establish the actual production timestamps: the local SQL/custom-format backups available in this checkout do not contain customer 444 Demo, ID `70cb8f41-b943-4e8d-9825-f773cf1ceea0`, or vouchers CPV-0032 through CPV-0035. A matching exported workspace backup is still needed to confirm production chronology.

## Aggregate check

The provided totals reconcile to sales of PKR 2,400, returns of PKR 1,000, net sales of PKR 1,400, cash refunds of PKR 600, and net cash receipts of PKR 1,800. Under the conditional source assignments above, PKR 400 remains in the advance. The report must verify actual cash and bank totals against the exported store before any separately approved remediation is considered.

No production database modification, migration, payment deletion, return deletion, paid amount rewrite, or compensating cash transaction is part of this proposal. Adding optional source-attribution fields to the existing JSON store does not require a SQL schema migration; older unallocated refund rows remain readable and are reported for review.
