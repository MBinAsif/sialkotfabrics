# Nightly reconciliation

The production Vercel cron calls `/api/cron/reconciliation` daily at 18:00 UTC
(23:00 Asia/Karachi). Pakistan has no daylight-saving adjustment. Vercel Hobby
can invoke within that hour; use a plan supporting precise timing if required.

## Activation

1. Run `pnpm db:migrate` against the intended production database. Migration 005
   adds reconciliation run/result tables; it does not change business records.
2. Set a random `CRON_SECRET` of at least 32 bytes in the Vercel production environment.
   Never put it in client code, a public environment variable, or a query string.
3. Deploy the reviewed code to production. Cron does not run on preview or localhost.
4. Trigger the endpoint once with the secret as a Bearer Authorization header.
   Check the persisted results and Vercel cron logs, then verify the first scheduled run.

No local Codex automation is needed; this runs while the computer is off.

## Coverage and limits

Each workspace is checked at its recorded revision. The checker counts every
saved collection, finds duplicate IDs/document numbers and invalid numeric fields,
checks catalog/stock, negative stock, orphan movements, transfer pairs, chart,
bank and journal validation, posted journal balance, expense report counts/totals,
monthly and all-time dashboard expenses, cash statement/ledger agreement and
bank breakdown. Billing, sales and purchase report bill counts/totals and
inventory report quantities are also compared with their source records.
Deleted catalog entries are excluded from current valuation.

The checker also generates every report offered in the selector for all-time,
current-month, and previous-month ranges. It verifies row/column structure,
linked row IDs, finite numbers, Trial Balance and Balance Sheet agreement,
expense totals, product sales/COGS, stock aging quantities, bank and cash
closing balances, daily cash arithmetic, partner capital, and fund movements.
`reportCounts` in each stored result lists the checked report/range combinations.

This is a data reconciliation, not a browser test of every page, every business
rule, or a physical cash/bank statement reconciliation. Bank breakdown checks
do not independently confirm the bank's actual statement. Keep browser regression
checks and external statement reviews. “Passed” means these listed checks passed.

Checks run at 23:00, so transactions after 23:00 are checked in the next run.
Concurrent writes after a workspace snapshot do not alter that run's result.
No sales, payments, stock or other business records are automatically repaired.

## Results and failures

`reconciliation_runs` stores run times, business date, status, workspace count,
issue count and execution failures. `reconciliation_results` stores each workspace
revision, totals and issue details. The endpoint returns 409 for discrepancies,
500 for execution failures, 401 for bad/missing authentication, and 200 for success
or an overlapping invocation skipped by a PostgreSQL advisory lock.

A timed-out function can leave a run marked `running`; treat any such run older
than 10 minutes as incomplete, never as a pass. Check daily for a missing run too:

```sql
SELECT id, started_at, finished_at, business_date, status, checked_count, issue_count
FROM reconciliation_runs ORDER BY started_at DESC LIMIT 10;

SELECT workspace, revision, result
FROM reconciliation_results
WHERE run_id = '<run-id>' AND result->>'status' <> 'passed';
```

Issues and execution failures also appear in Vercel function logs. No email,
SMS or external monitoring destination is configured by this change. An external
uptime monitor is needed to alert when the scheduler never invokes the job.
Use the Vercel Cron Jobs page to manually rerun after resolving a failure;
overlap is prevented, and separate completed retries retain their own run IDs.

For a manual check without persisting results: `pnpm exec tsx scripts/check-reconciliation.ts`.
