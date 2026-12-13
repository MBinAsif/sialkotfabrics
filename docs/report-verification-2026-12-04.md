# Report verification — 4 December 2026

Scope: all 30 report types in the selector. Both saved workspaces were read in a read-only database transaction; no business data was changed.

## Verification

- 90 report/range combinations per workspace: all-time, December to date, and November cutoff.
- Both workspace audits passed structural and cross-report checks.
- All 30 report screens were opened in the local browser.
- Muzzamil: Expense Report = 150 entries / Rs 998,230; Inventory and Product & Inventory = 211 catalog products.
- Trial Balance: Expenses debit Rs 998,230; Cash credit Rs 998,230.
- Browser November filter and downloaded CSV agree: 4 expenses / Rs 25,720.

## Corrections

- Reports use saved activity in cleanup mode. Only deleted test-product cleanup openings are omitted; real historical transactions are preserved.
- Missing Cash/Bank settlement heads are derived from saved movements when needed.
- Account aging includes opening balances, settled credits, and the cutoff date.
- Yearly summaries respect selected dates and show corrections in their correction period.
- Bank report includes unassigned entries and respects each account opening date.
- Balance Sheet preserves negative contra-asset balances.
- Supplier ledger shows forwarded cheque settlements on the actual settlement date.
- Bill discount columns include both line and bill discounts.
- Customer Business Report discloses refunded/transferred credit so balances reconcile.
- Draft purchase searches resolve the supplier for PRO references.
- Damage location filters are applied.
- Deleted test products do not inflate current stock/aging/product counts; genuine deleted-product period history remains available.
- Stock aging offsets previous shortages and preserves lot age across transfers.
- Product summaries group quantities by UOM; fractional stock quantities retain three decimals.
- Payment Report is available in the selector and its combined records sort consistently.

## Automated protection

The nightly reconciliation now audits every report in all three date ranges, including row/column and linked-ID alignment, finite numbers, Trial Balance, Balance Sheet, expense totals, product revenue/COGS, stock quantities, cash and bank totals, partner balances, and fund-movement equations. Regression cases cover the corrected paths.

## Saved snapshot report row counts

These are all-time counts through 4 December 2026. Summary reports count summary rows, not transactions.

| Report | Muzzamil workspace | Other workspace |
|---|---:|---:|
| Cash-in-hand report | 6 | 6 |
| Bank-balance report | 0 | 1 |
| Cash Flow / Fund Movement Report | 6 | 6 |
| Unposted bills | 0 | 1 |
| Billing report | 0 | 38 |
| Sales report | 0 | 38 |
| Cash-sale report | 0 | 25 |
| Credit-sale report | 0 | 3 |
| Purchase report | 0 | 36 |
| Inventory report | 211 | 18 |
| Damage report | 0 | 10 |
| Product & inventory report | 211 | 18 |
| Stock movement report | 0 | 193 |
| Stock aging report | 0 | 13 |
| Daily cash sheet | 1 | 1 |
| Expense report | 150 | 4 |
| Payment report | 0 | 171 |
| Customer business report | 0 | 24 |
| Customer ledger | 0 | 173 |
| Supplier ledger | 0 | 171 |
| Receivables report | 0 | 18 |
| Payables report | 0 | 19 |
| Partner capital report | 0 | 3 |
| Account aging report | 0 | 22 |
| Yearly summary | 1 | 1 |
| Trial balance | 2 | 15 |
| Profit & Loss Report | 7 | 7 |
| Balance sheet | 2 | 11 |
| Accounts Head report | 9 | 20 |
| Date-wise transaction report | 150 | 557 |

## Limits

These checks verify the saved snapshots and tested scenarios. They do not certify physical cash, external bank statements, every future transaction combination, or production UI before deployment. The local browser checks used the Muzzamil workspace; the second workspace was checked through database snapshots and automated tests. These changes require a production deployment.
