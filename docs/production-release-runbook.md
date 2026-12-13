# Stockwell production release runbook

This runbook prepares release 0.1.0's accounting fixes and document numbering migration. It does not authorize or execute production changes. Require the named operator's explicit approval immediately before production backup, migration, deployment, historical attribution, or any write operation. Keep historical refund remediation separate from the application release.

## 0. Local setup and safe connection review

Run from the repository root on macOS. Homebrew PostgreSQL 18 client tools are available at `/usr/local/opt/postgresql@18/bin`; install them on another Mac with `brew install postgresql@18`. Never paste connection URLs into chat, shell transcripts, tickets, or command output.

Inspect local configuration without sourcing it as shell code and without printing values. Node's built-in env-file parser handles the repository's `.env.local` format:

```zsh
cd "/Users/userr/Documents/Codes/Product Management System/stockwell"
node --env-file=.env.local --input-type=module <<'NODE'
for (const key of ['DATABASE_URL', 'DATABASE_MIGRATION_URL', 'DATABASE_URL_UNPOOLED']) {
  const raw = process.env[key];
  if (!raw) { console.log(`${key}: unset`); continue; }
  try {
    const u = new URL(raw);
    console.log(`${key}: set host=${u.hostname} port=${u.port || '(default)'} db=${u.pathname.slice(1)} sslmode=${u.searchParams.get('sslmode') || '(driver default)'}`);
  } catch { console.log(`${key}: set but not a valid URL`); }
}
NODE
```

This prints host, database name, and SSL mode only. Do not use `set -x`. For Neon, preserve `sslmode=verify-full` on pooled and direct URLs. Never remove SSL parameters to work around a connection error. The migration runner prefers `DATABASE_MIGRATION_URL`; review which target it selects before running it.

The configured target is self-hosted PostgreSQL 18.7 on Netcup/Dokploy (`159.195.69.195:5433`, database `sialkot-fabrics`). Its runtime `DATABASE_URL` is configured with `sslmode=disable`; the unpooled URL's `sslmode=verify-full` request was rejected by the server. Do not run the direct-connection examples against that endpoint or change TLS settings to make them work. The database operator has verified server-local terminal access; use an approved encrypted transport for application/remote administration before any further remote DB access. The 25 November operator-created dump remains in temporary container storage; see Section 1.

## 1. Complete production backup

The PostgreSQL dump below backs up the full database. It does not include S3-compatible attachment binaries or unsynced device queues. During the approved maintenance window, first have each workspace owner sync pending changes and download **Settings → Excel export & weekly backup → Download full backup (.zip)**. This ZIP contains that workspace's business data, audit history, and uploaded attachment files; the Excel file is not attachment-complete. Repeat for every workspace and record workspace ID/revision, download time, file size, and SHA-256. Then take the PostgreSQL dump below so auth/team/global database state is also captured. Keep all artifacts encrypted at rest outside the repository/iCloud sync. Do not claim a complete backup until both database and every workspace ZIP are verified.

Current operator evidence: `/tmp/stockwell-production-20261125-164611.dump`, PostgreSQL custom format, approximately 213 KB, SHA-256 `1677f593d1c7abaee13eeb9ee7c38cf39e02c437510806db3d662d5045e14560`, 69 TOC entries, 80 manifest lines. Archive listing passed; schema and table data include auth, audit/archive, migration, and numbering tables. It is still in temporary container storage, has not been restored, and is not verified complete disaster-recovery coverage. The release owner said to leave it there; do not transfer, delete, overwrite, or restart the database container. No workspace ZIP attachment bundle or cluster-wide role backup is included in the evidence. The procedure below is for a future approved durable backup after secure transport is available.

Use the approved **direct** production URL in a protected interactive shell. Enter it at a hidden prompt so it is not stored in shell history. The helper below writes libpq connection fields to a mode 600 temporary service file, so the password does not appear in `pg_dump`/`psql` arguments.

```zsh
set -euo pipefail
umask 077
export PATH="/usr/local/opt/postgresql@18/bin:$PATH"
export PGSSLMODE=verify-full
read -rs "DATABASE_MIGRATION_URL?Paste approved direct production URL (hidden): "
export DATABASE_MIGRATION_URL
printf '\n'
PGSERVICEFILE="$(mktemp "${TMPDIR:-/tmp}/stockwell-pgservice.XXXXXX")"
chmod 600 "$PGSERVICEFILE"
export PGSERVICEFILE
trap 'rm -f "$PGSERVICEFILE"' EXIT HUP INT TERM
node --input-type=module <<'NODE'
import { writeFileSync, chmodSync } from 'node:fs';
const u = new URL(process.env.DATABASE_MIGRATION_URL);
if (!['postgres:', 'postgresql:'].includes(u.protocol)) throw new Error('Expected a PostgreSQL URL');
const q = (s) => String(s).replaceAll('\\', '\\\\').replaceAll("'", "\\'");
const values = {
  host: u.hostname,
  port: u.port || '5432',
  dbname: decodeURIComponent(u.pathname.slice(1)),
  user: decodeURIComponent(u.username),
  password: decodeURIComponent(u.password),
  sslmode: u.searchParams.get('sslmode') || 'verify-full',
};
const body = '[stockwell_release]\n' + Object.entries(values).map(([k,v]) => `${k}='${q(v)}'`).join('\n') + '\n';
writeFileSync(process.env.PGSERVICEFILE, body, { mode: 0o600 });
chmodSync(process.env.PGSERVICEFILE, 0o600);
NODE
unset DATABASE_MIGRATION_URL
BACKUP_DIR="$HOME/Stockwell-secure-backups"
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
pg_dump --format=custom --no-owner --no-acl --verbose \
  --dbname="service=stockwell_release" \
  --file="$BACKUP_DIR/stockwell-${STAMP}.dump" \
  2>"$BACKUP_DIR/stockwell-${STAMP}.dump.log"
pg_restore --list "$BACKUP_DIR/stockwell-${STAMP}.dump" >/dev/null
shasum -a 256 "$BACKUP_DIR/stockwell-${STAMP}.dump" | tee "$BACKUP_DIR/stockwell-${STAMP}.sha256"
psql "service=stockwell_release" -X -v ON_ERROR_STOP=1 -Atc \
  "select current_database(), current_user, current_setting('server_version'), now() at time zone 'utc';" \
  >"$BACKUP_DIR/stockwell-${STAMP}.source.txt"
printf 'Backup created: %s\n' "$BACKUP_DIR/stockwell-${STAMP}.dump"
```

Confirm the dump contains all schemas/tables and expected row counts against the source. Validate each workspace ZIP using the application's restore-file validation in a disposable matching workspace or the documented restore procedure; verify its embedded checksum, workspace ID/revision, audit count, and every attachment hash. Protect `source.txt` as operational metadata. For an exact cluster recovery requirement, also coordinate provider snapshots/PITR and role/global-object backup with the database administrator; `pg_dump` is database-level and does not back up cluster roles or external objects.

## 2. Restore and prove the backup

Restore into a new isolated local database, never over the source. Confirm PostgreSQL major-version compatibility first. The restore target must not be production.

```zsh
export PATH="/usr/local/opt/postgresql@18/bin:$PATH"
BACKUP_FILE="/absolute/path/to/stockwell-YYYYMMDDTHHMMSSZ.dump"
createdb stockwell_restore_check
pg_restore --exit-on-error --no-owner --no-acl \
  --dbname=postgresql://localhost/stockwell_restore_check "$BACKUP_FILE"
psql postgresql://localhost/stockwell_restore_check -X -v ON_ERROR_STOP=1 -c \
  "select current_database(), count(*) as workspaces from workspaces;"
psql postgresql://localhost/stockwell_restore_check -X -v ON_ERROR_STOP=1 -c \
  "select count(*) as active_events from events;"
```

Compare workspace IDs/revisions, member counts, event counts, migration markers, largest JSON store sizes, document references, and a sample of ledger totals against the backup source inventory. Validate attachment hashes and object counts against the full backup export. Retain restore logs and checksum evidence. Remove the isolated test database only after review: `dropdb stockwell_restore_check`.

## 3. Migration preflight

Run locally against a restored copy first. Keep the protected service-file setup from Section 1 active in the same terminal, or create an equivalent staging service. These read-only checks identify target identity, PostgreSQL version, migration state, workspace count, legacy numbering maxima, deleted records, and existing numbering tables:

```zsh
psql "service=stockwell_release" -X -v ON_ERROR_STOP=1 <<'SQL'
\conninfo
select current_database(), current_user, current_setting('server_version'), now() at time zone 'utc' as checked_utc;
select count(*) as workspaces from workspaces;
select id, applied_at from stockwell_migrations order by id;
select to_regclass('public.document_sequences') as document_sequences,
       to_regclass('public.document_number_reservations') as document_number_reservations;
select collection, count(*) from deleted_records group by collection order by collection;
with refs as (
 select w.id as workspace, d.prefix, d.n
 from workspaces w
 cross join lateral jsonb_array_elements(
  (case when jsonb_typeof(w.store::jsonb->'invoices')='array' then w.store::jsonb->'invoices' else '[]'::jsonb end) ||
  (case when jsonb_typeof(w.store::jsonb->'purchases')='array' then w.store::jsonb->'purchases' else '[]'::jsonb end)
 ) item
 cross join lateral (select substring(item->>'number' from '^(INV|PUR|SL|PRO)-([0-9]+)$') as prefix,
                            substring(item->>'number' from '^(?:INV|PUR|SL|PRO)-([0-9]+)$')::bigint as n) d
 where d.n is not null
 union all
 select dr.workspace, d.prefix, d.n
 from deleted_records dr
 cross join lateral (select substring(dr.record->>'number' from '^(INV|PUR|SL|PRO)-([0-9]+)$') as prefix,
                            substring(dr.record->>'number' from '^(?:INV|PUR|SL|PRO)-([0-9]+)$')::bigint as n) d
 where dr.collection in ('invoices','purchases') and d.n is not null
)
select workspace, case when prefix in ('INV','PUR') then 'official_bill' when prefix='SL' then 'sales_draft' else 'purchase_draft' end as series,
       max(n) as legacy_max from refs group by workspace, series order by workspace, series;
SQL
```

The canonical seed calculation is the CTE in `migrations/004-document-numbering.sql`; the migration creates sequence/reservation tables and raises sequence maxima from active and archived references without editing workspace JSON. Review that SQL against the restored copy. The active candidate also recomputes the high-water mark from active, archived, and reserved references during each allocation, so it tolerates missing or stale counters left by the older application. Verify the selected staging database identity, schema, reference maxima, and application behavior. Require a fresh verified backup and a named rollback decision maker before any production release action.

Do not infer safety from a green integration test. Abort on wrong target, missing `003-deleted-records.sql` state, invalid reference data, an unexpected existing schema, absent backup proof, SSL/auth errors, or unexplained preflight differences.

## 4. Stage migration and application

Create a staging branch/database from the verified production backup using the provider's supported branching/restore process. Point staging app secrets only at this restored staging database and give it a staging `BETTER_AUTH_URL`; never use production secrets for preview. Run migration preflight and save its output. Then:

```zsh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
STOCKWELL_TEST_DATABASE_URL="$STAGING_ADMIN_URL" pnpm test:integration
pnpm build
DATABASE_MIGRATION_URL="$STAGING_DIRECT_URL" pnpm db:migrate
```

Run post-migration read-only queries below and the client acceptance test against staging. Verify sign-in, customer/supplier payments, returns, invoice posting, official sequence allocation, existing offline queue reconnect/review, attachments, reports, and permissions. Compare all financial totals and workspace revisions to the pre-migration snapshot. Save logs, source revision, and staging restore/migration timestamps. A staging database must be disposable or restorable from the verified backup.

## 5. Production release procedure (gated; do not run until approved)

1. Freeze feature scope and identify the exact reviewed Git commit. Require an independent code reviewer and release owner sign-off.
2. Schedule a low-traffic maintenance window. Ask users to stop writes; verify no client is actively submitting changes. Export/check device queues before any pause.
3. Create and verify the complete production backup and attachment inventory in Sections 1–2. Record checksum and restore evidence.
4. Re-run production preflight using the approved direct connection. Two people verify the database host/name and TLS mode without sharing credentials.
5. Build and verify the exact commit (`pnpm install --frozen-lockfile`, `pnpm typecheck`, `pnpm test`, `pnpm build`). Prepare the Vercel production deployment configuration and confirm production environment variables and `BETTER_AUTH_URL` in the Vercel UI without printing secrets, but do not promote/deploy the build yet.
6. Migration 004 is already recorded in the configured production database at `2026-11-25T14:39:45.125Z`. Do not run `pnpm db:migrate` against production and do not adjust counters manually. Using the approved secure read-only connection, confirm the migration marker, both numbering tables, constraints, per-workspace counters, archived maxima, and reservation states. If the read-only check is unavailable, keep the release gate closed.
7. After independent code review, complete backups, restored staging validation, secure database access review, repository-history exposure assessment, and release-owner approval, deploy only the exact approved commit through the already-confirmed Vercel project (`aierpify` / `aierpifys-projects` / `stockwell`, `prj_pzJjnWAWWxttaxMEUGDPydhkjytx`). The latest local application candidate is `ad3f7cdc8b9048496161027aa3d86e5653a358bc`, squashed onto local `main`; the push failed because GitHub could not be resolved. No deployment occurred. This runbook intentionally contains no production deploy command. Record the deployment ID, URL, commit SHA, build result, and alias state; verify that the active production commit matches the approved SHA.
8. Verify read-only queries, login, invoice numbering, sync and reports. Resume writes only after release owner accepts checks. Preserve deployment URL, commit, migration result, backup checksum, and operator names.

## 6. Rollback and compatibility

Migration 004 adds `document_sequences` and `document_number_reservations`, seeds maxima, and does not rewrite existing workspace JSON. It is additive and has no destructive down migration. The deployed baseline `4adf9eb…` predates the migration and ignores both tables. It also lacks the candidate's source-aware refund safeguards. An app-only rollback while writes continue can reuse archived or retired references and can mishandle new refund records.

If the new app fails after release, pause writes and preserve device queues. Prefer a forward corrective release. Do not roll back to `4adf9eb…` and reopen writes unless a separately reviewed compatible build preserves source-aware accounting, active/archived/retired/reserved number high-water marks, and idempotent synchronization. Keep the additive tables and reservations. Reconcile every post-release transaction and device queue before reopening writes. Database restoration is not the default rollback: it can discard legitimate transactions after the backup and requires a separately approved recovery decision, complete backup/attachment coverage, and transaction reconciliation. Resume writes only after staging rehearsal and signed verification of app/schema compatibility.

## 7. Post-deployment read-only verification SQL

Use only `SELECT` statements against the confirmed production URL. Do not use a superuser for routine checks.

```zsh
psql "service=stockwell_release" -X -v ON_ERROR_STOP=1 <<'SQL'
select current_database(), current_user, current_setting('server_version'), now() at time zone 'utc' as checked_utc;
select id, applied_at from stockwell_migrations order by id;
select count(*) as workspaces from workspaces;
select count(*) as sequence_rows from document_sequences;
select series, count(*) as rows, min(last_value) as min_value, max(last_value) as max_value
from document_sequences group by series order by series;
select state, count(*) from document_number_reservations group by state order by state;
select count(*) as duplicate_workspace_numbers from (
 select w.id, document->>'number' as number
 from workspaces w cross join lateral jsonb_array_elements(
  (case when jsonb_typeof(w.store::jsonb->'invoices')='array' then w.store::jsonb->'invoices' else '[]'::jsonb end) ||
  (case when jsonb_typeof(w.store::jsonb->'purchases')='array' then w.store::jsonb->'purchases' else '[]'::jsonb end)
 ) as docs(document)
 group by w.id, document->>'number' having count(*) > 1
) duplicates;
select count(*) as missing_workspace_movement_refs from workspaces w
where exists (select 1 from jsonb_array_elements(
  case when jsonb_typeof(w.store::jsonb->'movements')='array' then w.store::jsonb->'movements' else '[]'::jsonb end
 ) as movement_rows(movement) where coalesce(movement->>'reference','') = '');
SQL
```

Compare workspace counts/revisions and business aggregates with the signed pre-deploy baseline. Because financial records live inside `workspaces.store`, derive customer/supplier balances, invoice totals, returns, payments, and cash/bank totals using the application's read-only report/export path or a reviewed SQL extractor; do not improvise JSON accounting formulas during the release. Store query output securely and redact contact information. Investigate all differences before closing the window.

## 8. Manual historical reconciliation: CPV-0032–CPV-0035

This is separate from release and requires explicit business approval for each historical attribution. Never edit production records as part of deployment. Use a read-only export/backup and `pnpm exec tsx scripts/report-unallocated-refunds.ts <input.json> <report.json>` to produce proposals. The supplied chronology gives CPV-0032/0033 as PKR 100 each against INV-00058's PKR 200 return credit. CPV-0034/0035 are each PKR 200, with notes naming INV-00058 after its credit was exhausted; both remain ambiguous. The PKR 800 advance arose from RTN-00020 / INV-00059. Do not silently charge either later refund to this advance.

Procedure:

1. Export the authoritative workspace snapshot and audit events read-only; verify workspace/customer IDs and exclude the same-name supplier. Preserve original files and checksums.
2. Generate the report and compare its source candidates/availability immediately before each voucher with the dated ledger and cash/bank reports. Confirm aggregate sales 2,400, returns 1,000, refunds 600, net receipts 1,800, remaining credit 400.
3. Present CPV-0032, CPV-0033, CPV-0034, and CPV-0035 separately to the authorized business approver. Record the selected source, evidence, approver, date, and rationale. CPV-0034 and CPV-0035 require explicit resolution; if unsupported, retain ambiguous status.
4. Make no historical change without separate written authorization naming exact payment IDs, exact linkage, operator, and approved method. First confirm that the deployed application has a supported, audited historical correction workflow; the current reconciliation report is read-only and does not itself write attribution. If no such workflow exists, stop and obtain a separately reviewed correction design before changing data. Preserve the original voucher rows, add an attributable dated correction only through the approved method, and reconcile ledgers and cash/bank totals afterward. Retain before/after exports and the approval record.

## 9. Client acceptance test: original 444 Demo complaint

Run in restored staging with the client or designated acceptance owner. Use a disposable copy and record screen capture/evidence; never create test transactions in production. Create a customer named 444 demo and a supplier with the same name to prove identity isolation. Reproduce: invoice 20 yards × PKR 20 (paid 400 cash); return 10 yards (PKR 200 credit); refund two PKR 100 amounts; invoice 100 yards × PKR 20 (paid 2,000); return 40 yards (PKR 800); transfer return credit to advance without cash movement; then enter two separate PKR 200 historical-style account refunds only if the test workflow permits, leaving attribution unresolved for review.

Acceptance assertions:

- INV-00058 equivalent shows its original PKR 200 credit after RTN equivalent; the first two refunds consume it exactly once, leaving zero available from that invoice.
- The later PKR 800 return creates PKR 800 advance with no cash/bank movement.
- Later ambiguous refunds are not assigned to the settled invoice or advance without approval; show a review warning and no duplicate spendable credit.
- Totals match: gross sales 2,400; returns 1,000; net sales 1,400; cash refunds 600; net receipts 1,800; remaining credit 400.
- Starting a refund from Customers and Suppliers routes to Payments and succeeds only for a user with Payments authority. Unauthorized roles are rejected by the server. Verify Billing/Sales/Purchases/Returns paths preserve their intended linked workflows.
- Test online post, offline queue, reconnect, duplicate retry, and stale revision. Confirm each accepted event posts once, blocked items remain visible, and no queue is silently discarded.
- Client confirms the invoice credit no longer appears reusable after refund and approves the displayed workflow. Record client, date, build/commit, outcome, issues, and sign-off. This test does not authorize historical production attribution.

## 10. Release notes

Resolved defects in this release:

- Multi-source refunds duplicated cash/bank settlement rows; settlements now split proportionally, conserve rounding residuals, and reconcile for customers and suppliers.
- Pending refund cheques reduced settled credit before clearance; settled, reserved, and available credit are now distinct through reports and ledgers.
- Negative opening balances were missing as refund sources; partial/full refunds, mixed sources, bill application, and reservations are handled.
- Legacy source-less refunds could leave advance credit over-available; historical rows remain untouched and constrain availability without note-only attribution.
- Refund source proposals now follow exact chronology, preserve unresolved ambiguity, and leave report inputs unchanged.
- Customer/supplier profile refund actions submitted under the wrong module; UI routing and server authorization now require Payments for account-level refunds while preserving linked return/correction paths.
- Document numbering now uses durable workspace counters/reservations and seeds active and archived references without renumbering historical documents.
- Paid bill reversals require an explicit disposition; partial refunds preserve retained credit and link correction records.
- Product identity is snapshotted on posted bill lines; later catalog edits do not alter historical invoice identity.
- Product base units are protected after transaction history, and dated balance snapshots remain labeled as recorded values.

Validation recorded: latest status-follow-up typecheck passed; application tests 376/376, including full customer and supplier settlement status and UI surfaces; PostgreSQL integration tests 40/40 on disposable local PostgreSQL 18 for the backend-identical candidate before this UI-only follow-up; lint exits 0 with one existing `next(no-assign-module-variable)` warning in `tests/p1.cjs`; production build passes through the configured Webpack fallback because Turbopack cannot bind its local port in the sandbox. Production deployment, restored staging validation, complete persistent backup/restore, existing-client synchronization, independent reviewer sign-off, historical refund approval, and client acceptance remain pending release gates.
