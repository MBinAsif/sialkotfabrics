# StockHale — Product Management System (White Label)

An inventory management system with offline workspaces, Neon-compatible PostgreSQL storage, and Better Auth email/password sessions. The Vercel application never writes database files to its local filesystem. 

## Table of contents

- [Features](#features)
- [Tech stack](#tech-stack)
- [Quick start](#quick-start)
- [Environment variables](#environment-variables) 
- [Scripts](#scripts) 
- [Deployment (Vercel + Neon)](#deployment-vercel--neon)
- [Linked Neon project](#linked-neon-project)
- [Migrating existing SQLite data](#migrating-existing-sqlite-data)
- [Costs and operation](#costs-and-operation)
- [Testing and verification](#testing-and-verification)
- [Offline sync and conflict handling](#offline-sync-and-conflict-handling)
- [Excel exports and weekly backups](#excel-exports-and-weekly-backups)
- [Further reading](#further-reading)

## Features

- **Inventory management** with invoices, purchases, and team workspaces.
- **Offline workspaces** with queued device changes that sync when back online.
- **Email/password authentication** via Better Auth, with invited team-member signup.
- **Conflict-safe sync**: stale device changes are merged when independent, blocked when overlapping, and never silently overwrite server records.
- **Duplicate bill references**: colliding offline invoice or purchase numbers are reassigned to the next available reference during recovery or server validation.
- **Durable email outbox** in Postgres with automatic retries.
- **Excel export and weekly backup reminders** for workspace owners.
- **White-label ready**: public signup can be disabled with a single flag.

## Tech stack

| Area | Technology |
| --- | --- |
| Runtime | Node 24+ |
| Package manager | pnpm |
| Database | PostgreSQL (Neon-compatible, pooled connections) |
| Auth | Better Auth (runs inside `/api/workspace`) |
| Hosting | Vercel |
| Email (optional) | Resend |
| Private file storage | Neon `invoices` bucket |

## Quick start

**Prerequisites:** Node 24+, pnpm, and PostgreSQL (Neon or a local database).

```sh
pnpm install
cp .env.example .env.local   # then edit the values below
pnpm db:migrate              # creates Better Auth and workspace tables
pnpm dev
```

Open the app and create an account at `/sign-up`.

> No demo account is seeded. Sign-in requires an account created in the configured database.

## Environment variables

| Variable | Required | Description |
| --- | --- | --- |
| `DATABASE_URL` | Yes | PostgreSQL connection string. On Neon, use the **pooled** string (hostname contains `-pooler`) with `sslmode=verify-full` for explicit certificate and hostname verification; preserve other supplied parameters. |
| `BETTER_AUTH_SECRET` | Yes | Random secret, at least 32 characters. Keep it stable across releases; changing it invalidates all sessions. |
| `BETTER_AUTH_URL` | Yes | Exact origin of the deployment, e.g. `https://stockwell-six.vercel.app` for production. |
| `DISABLE_PUBLIC_SIGNUP` | No | Set to `true` to hide and reject public workspace signup while keeping invited team-member signup available. |
| `DATABASE_MIGRATION_URL` | No | Direct database connection used for migrations. When set, it takes precedence over `DATABASE_URL`. Otherwise migration scripts use `DATABASE_URL`, then `DATABASE_URL_UNPOOLED` only when `DATABASE_URL` is unset. For Neon, use `sslmode=verify-full`. |
| `STOCKWELL_TEST_DATABASE_URL` | No | Dedicated admin connection for the integration test suite. |

**Security:** never prefix the database URL or auth secret with `NEXT_PUBLIC_`.

## Scripts

| Command | Purpose |
| --- | --- |
| `pnpm dev` | Start the development server |
| `pnpm build` | Production build with Turbopack and persistent build caching |
| `pnpm build:webpack` | Production build with Webpack (fallback) |
| `pnpm db:migrate` | Apply database migrations (run explicitly) |
| `pnpm db:import-sqlite <path>` | Import legacy SQLite data |
| `pnpm typecheck` | Type-check the project |
| `pnpm test` | Unit tests (no database needed) |
| `pnpm test:integration` | Integration tests (needs a local PostgreSQL role that can create databases) |

`npm run <script>` also works for each of these. 

## Deployment (Vercel + Neon)

1. **Create a Neon project**, starting on the Free plan. Choose a region close to your Vercel function region and leave scale-to-zero enabled.
2. **Set `DATABASE_URL`** in Vercel to Neon's pooled connection string.
3. **Set auth variables**: a random `BETTER_AUTH_SECRET`, and `BETTER_AUTH_URL=https://stockwell-six.vercel.app` for this production deployment.
4. **Run migrations** from a trusted local environment configured with the same values:
   ```sh
   pnpm db:migrate
   ```
   Optionally set `DATABASE_MIGRATION_URL` to Neon's direct connection. Migrations run explicitly — never during a build or on sign-in.
5. **Deploy or redeploy** on Vercel and create your account. New instances and deployments now share persistent data and sessions.

### Environment separation

- Use separate Neon branches for **Production** and **Preview** deployments, each with its own exact `BETTER_AUTH_URL`.
- Do not point unreviewed preview deployments at production data.

### How authentication is wired

Better Auth runs inside `/api/workspace` through its server APIs. This keeps existing forms, invitation validation, and offline caches compatible, and no public alternative signup endpoint bypasses workspace provisioning. Account, password credential, session, and workspace/membership creation commit together.

## Linked Neon project

This directory is linked to `bitter-voice-14099151`, branch `production`.

- [neon.ts](neon.ts) declares the private `invoices` bucket using the requested `preview.buckets` syntax. The CLI currently accepts it but recommends the top-level `buckets` key for new configurations.
- Run `neon deploy` to apply the backend policy and refresh Neon variables in `.env.local`.
- The `.neon` context and `.env.local` are ignored by Git. Use the production website origin when configuring Vercel.
- `neon deploy` does **not** publish the frontend or update Vercel environment variables.

## Migrating existing SQLite data

If you have accounts or records in `.stockwell/workspace.sqlite`:

1. Stop writes to the old deployment and back up the database (including any WAL state).
2. With the destination configured, run:
   ```sh
   pnpm db:import-sqlite /absolute/path/to/workspace.sqlite
   ```

What to expect:

- The source is opened **read-only**.
- Preserved: user/workspace IDs, legacy passwords, records, permissions, invitations, audit history, read markers, and the email outbox.
- Old sessions are invalidated; users must sign in again.
- ID or email conflicts abort and roll back the **entire** import; nothing is overwritten.
- Do not run the old and new deployments as simultaneous writers.
- If your only data is in a browser cache, use the existing **Settings** import on an empty workspace.

## Costs and operation

- **Auth:** Better Auth runs in the app and adds no hosted authentication subscription.
- **Database:** Neon can start on its Free plan; see [Neon pricing](https://neon.com/pricing). Vercel hosting and optional Resend email are billed separately.
- **Connections:** the app uses a small reusable pool, Neon's external pooler, and Vercel's pool suspension helper.
- **Polling:** background tabs stop polling so idle databases can suspend. Visible workspaces poll every 15 seconds; active use still consumes compute.
- **Concurrency:** inventory updates lock the workspace row and check revisions inside a transaction.
- **Email retries:** retries stay durable in Postgres. On Vercel they drain during authenticated API activity or via the Settings retry action; there is no perpetual background timer. To deliver email while every client is closed, add a scheduled worker suited to your requirements (note that frequent schedules prevent scale-to-zero).

## Testing and verification

```sh
pnpm typecheck
pnpm test
pnpm test:integration
pnpm build
```

The integration suite:

- requires a local PostgreSQL role that can create databases;
- defaults to `postgresql://localhost/postgres`;
- creates a uniquely named test database and removes it afterward;
- never reuses application tables;
- can be pointed at a dedicated admin connection via `STOCKWELL_TEST_DATABASE_URL`.

Unit tests need no database.

## Offline sync and conflict handling

Each device saves pending changes locally and sends them to the workspace when it is online. The server serializes writes by locking the workspace row and checking its revision in the same transaction. A stale revision is rejected with a `409 revision-mismatch`; the client fetches the current snapshot and attempts to replay each queued change independently.

- Independent changes can sync while an unrelated change remains blocked for review.
- A blocked change and later changes that depend on its records stay in the local queue. Independent later changes are rebuilt from their own deltas so they do not accidentally include the blocked edit.
- The sync client sends one queued change at a time and uses its stable event ID to recognize a retry after the server committed but the response was lost.
- Revision conflicts are retried automatically a limited number of times. Record-level conflicts, permission failures, invalid data, and server errors preserve pending data and are surfaced for review or retry; they are not treated as offline success.
- A posted invoice or purchase whose number has already been used keeps its internal record ID and linked payments. Sync assigns the incoming bill a unique number and updates its stock movement references. Invoice and purchase references share one uniqueness check.
- The replaced number is retained in the bill's `previousNumbers` history, included in the audit entry, and remains searchable. A sync notice identifies the new reference. Corrected invoice/PDF reprints show both the current and previous references and explain that the corrected copy should accompany any earlier copy.

If an offline invoice was printed before it synced, the paper copy cannot be changed remotely. Reprint the corrected invoice from Stockwell and provide it with the earlier copy. A duplicate-number reassignment preserves the bill's identity and financial links; it does not cancel or reverse the bill.

The conflict scenarios are tracked in [docs/SYNC-CONFLICT-EDGE-CASES.md](docs/SYNC-CONFLICT-EDGE-CASES.md). Run `pnpm test` for the database-free sync regression suite. The real two-device database concurrency test is part of `pnpm test:integration` and requires PostgreSQL as described above.

## Excel exports and weekly backups

Workspace owners can download all data from **Settings → Excel export & weekly backup**.

The `.xlsx` workbook includes:

- every store collection;
- separate invoice and purchase line sheets;
- team details and audit history;
- pending device changes;
- a lossless JSON cache snapshot, split into ordered parts on the **Backup snapshot** sheet.

Long values in the readable sheets are abbreviated to fit Excel's cell limit; the snapshot retains the full value.

**Reminder behavior**

- A first backup is prompted immediately; after a download is requested, the next reminder is due seven days later.
- Postponing or closing the prompt delays it by one hour.
- Reminder dates are saved per workspace and owner in this browser, and checked while the app is open and when it regains focus.
- The browser controls the final save location and may ask permission. The app cannot verify a completed save or run downloads when closed.
- If a download is cancelled or blocked, retry from Settings.

> Workbooks are downloadable copies only. There is currently no Excel restore/import flow. 

## Further reading

- [Workspace operation](docs/WORKSPACE.md) — offline queues and permissions.
- [Sync conflict edge cases](docs/SYNC-CONFLICT-EDGE-CASES.md) — regression matrix for independent changes, conflicts, retries, and duplicate bill references.
# StockHale — Product Management System (White Label)

An inventory management system with offline workspaces, Neon-compatible PostgreSQL storage, and Better Auth email/password sessions. The Vercel application never writes database files to its local filesystem.

## Table of contents

- [Features](#features)
- [Tech stack](#tech-stack)
- [Quick start](#quick-start)
- [Environment variables](#environment-variables)
- [Scripts](#scripts)
- [Deployment (Vercel + Neon)](#deployment-vercel--neon)
- [Linked Neon project](#linked-neon-project)
- [Migrating existing SQLite data](#migrating-existing-sqlite-data)
- [Costs and operation](#costs-and-operation)
- [Testing and verification](#testing-and-verification)
- [Offline sync and conflict handling](#offline-sync-and-conflict-handling)
- [Excel exports and weekly backups](#excel-exports-and-weekly-backups)
- [Further reading](#further-reading)

## Features

- **Inventory management** with invoices, purchases, and team workspaces.
- **Offline workspaces** with queued device changes that sync when back online.
- **Email/password authentication** via Better Auth, with invited team-member signup.
- **Conflict-safe sync**: stale device changes are merged when independent, blocked when overlapping, and never silently overwrite server records.
- **Duplicate bill references**: colliding offline invoice or purchase numbers are reassigned to the next available reference during recovery or server validation.
- **Durable email outbox** in Postgres with automatic retries.
- **Excel export and weekly backup reminders** for workspace owners.
- **White-label ready**: public signup can be disabled with a single flag.

## Tech stack

| Area | Technology |
| --- | --- |
| Runtime | Node 24+ |
| Package manager | pnpm |
| Database | PostgreSQL (Neon-compatible, pooled connections) |
| Auth | Better Auth (runs inside `/api/workspace`) |
| Hosting | Vercel |
| Email (optional) | Resend |
| Private file storage | Neon `invoices` bucket |

## Quick start

**Prerequisites:** Node 24+, pnpm, and PostgreSQL (Neon or a local database).

```sh
pnpm install
cp .env.example .env.local   # then edit the values below
pnpm db:migrate              # creates Better Auth and workspace tables
pnpm dev
```

Open the app and create an account at `/sign-up`.

> No demo account is seeded. Sign-in requires an account created in the configured database.

## Environment variables

| Variable | Required | Description |
| --- | --- | --- |
| `DATABASE_URL` | Yes | PostgreSQL connection string. On Neon, use the **pooled** string (hostname contains `-pooler`) with `sslmode=verify-full` for explicit certificate and hostname verification; preserve other supplied parameters. |
| `BETTER_AUTH_SECRET` | Yes | Random secret, at least 32 characters. Keep it stable across releases; changing it invalidates all sessions. |
| `BETTER_AUTH_URL` | Yes | Exact origin of the deployment, e.g. `https://stockwell-six.vercel.app` for production. |
| `DISABLE_PUBLIC_SIGNUP` | No | Set to `true` to hide and reject public workspace signup while keeping invited team-member signup available. |
| `DATABASE_MIGRATION_URL` | No | Direct database connection used for migrations. When set, it takes precedence over `DATABASE_URL`. Otherwise migration scripts use `DATABASE_URL`, then `DATABASE_URL_UNPOOLED` only when `DATABASE_URL` is unset. For Neon, use `sslmode=verify-full`. |
| `STOCKWELL_TEST_DATABASE_URL` | No | Dedicated admin connection for the integration test suite. |

**Security:** never prefix the database URL or auth secret with `NEXT_PUBLIC_`.

## Scripts

| Command | Purpose |
| --- | --- |
| `pnpm dev` | Start the development server |
| `pnpm build` | Production build with Turbopack and persistent build caching |
| `pnpm build:webpack` | Production build with Webpack (fallback) |
| `pnpm db:migrate` | Apply database migrations (run explicitly) |
| `pnpm db:import-sqlite <path>` | Import legacy SQLite data |
| `pnpm typecheck` | Type-check the project |
| `pnpm test` | Unit tests (no database needed) |
| `pnpm test:integration` | Integration tests (needs a local PostgreSQL role that can create databases) |

`npm run <script>` also works for each of these. 

## Deployment (Vercel + Neon)

1. **Create a Neon project**, starting on the Free plan. Choose a region close to your Vercel function region and leave scale-to-zero enabled.
2. **Set `DATABASE_URL`** in Vercel to Neon's pooled connection string.
3. **Set auth variables**: a random `BETTER_AUTH_SECRET`, and `BETTER_AUTH_URL=https://stockwell-six.vercel.app` for this production deployment.
4. **Run migrations** from a trusted local environment configured with the same values:
   ```sh
   pnpm db:migrate
   ```
   Optionally set `DATABASE_MIGRATION_URL` to Neon's direct connection. Migrations run explicitly — never during a build or on sign-in.
5. **Deploy or redeploy** on Vercel and create your account. New instances and deployments now share persistent data and sessions.

### Environment separation

- Use separate Neon branches for **Production** and **Preview** deployments, each with its own exact `BETTER_AUTH_URL`.
- Do not point unreviewed preview deployments at production data.

### How authentication is wired

Better Auth runs inside `/api/workspace` through its server APIs. This keeps existing forms, invitation validation, and offline caches compatible, and no public alternative signup endpoint bypasses workspace provisioning. Account, password credential, session, and workspace/membership creation commit together.

## Linked Neon project

This directory is linked to `bitter-voice-14099151`, branch `production`.

- [neon.ts](neon.ts) declares the private `invoices` bucket using the requested `preview.buckets` syntax. The CLI currently accepts it but recommends the top-level `buckets` key for new configurations.
- Run `neon deploy` to apply the backend policy and refresh Neon variables in `.env.local`.
- The `.neon` context and `.env.local` are ignored by Git. Use the production website origin when configuring Vercel.
- `neon deploy` does **not** publish the frontend or update Vercel environment variables.

## Migrating existing SQLite data

If you have accounts or records in `.stockwell/workspace.sqlite`:

1. Stop writes to the old deployment and back up the database (including any WAL state).
2. With the destination configured, run:
   ```sh
   pnpm db:import-sqlite /absolute/path/to/workspace.sqlite
   ```

What to expect:

- The source is opened **read-only**.
- Preserved: user/workspace IDs, legacy passwords, records, permissions, invitations, audit history, read markers, and the email outbox.
- Old sessions are invalidated; users must sign in again.
- ID or email conflicts abort and roll back the **entire** import; nothing is overwritten.
- Do not run the old and new deployments as simultaneous writers.
- If your only data is in a browser cache, use the existing **Settings** import on an empty workspace.

## Costs and operation

- **Auth:** Better Auth runs in the app and adds no hosted authentication subscription.
- **Database:** Neon can start on its Free plan; see [Neon pricing](https://neon.com/pricing). Vercel hosting and optional Resend email are billed separately.
- **Connections:** the app uses a small reusable pool, Neon's external pooler, and Vercel's pool suspension helper.
- **Polling:** background tabs stop polling so idle databases can suspend. Visible workspaces poll every 15 seconds; active use still consumes compute.
- **Concurrency:** inventory updates lock the workspace row and check revisions inside a transaction.
- **Email retries:** retries stay durable in Postgres. On Vercel they drain during authenticated API activity or via the Settings retry action; there is no perpetual background timer. To deliver email while every client is closed, add a scheduled worker suited to your requirements (note that frequent schedules prevent scale-to-zero).

## Testing and verification

```sh
pnpm typecheck
pnpm test
pnpm test:integration
pnpm build
```

The integration suite:

- requires a local PostgreSQL role that can create databases;
- defaults to `postgresql://localhost/postgres`;
- creates a uniquely named test database and removes it afterward;
- never reuses application tables;
- can be pointed at a dedicated admin connection via `STOCKWELL_TEST_DATABASE_URL`.

Unit tests need no database.

## Offline sync and conflict handling

Each device saves pending changes locally and sends them to the workspace when it is online. The server serializes writes by locking the workspace row and checking its revision in the same transaction. A stale revision is rejected with a `409 revision-mismatch`; the client fetches the current snapshot and attempts to replay each queued change independently.

- Independent changes can sync while an unrelated change remains blocked for review.
- A blocked change and later changes that depend on its records stay in the local queue. Independent later changes are rebuilt from their own deltas so they do not accidentally include the blocked edit.
- The sync client sends one queued change at a time and uses its stable event ID to recognize a retry after the server committed but the response was lost.
- Revision conflicts are retried automatically a limited number of times. Record-level conflicts, permission failures, invalid data, and server errors preserve pending data and are surfaced for review or retry; they are not treated as offline success.
- A posted invoice or purchase whose number has already been used keeps its internal record ID and linked payments. Sync assigns the incoming bill a unique number and updates its stock movement references. Invoice and purchase references share one uniqueness check.
- The replaced number is retained in the bill's `previousNumbers` history, included in the audit entry, and remains searchable. A sync notice identifies the new reference. Corrected invoice/PDF reprints show both the current and previous references and explain that the corrected copy should accompany any earlier copy.

If an offline invoice was printed before it synced, the paper copy cannot be changed remotely. Reprint the corrected invoice from Stockwell and provide it with the earlier copy. A duplicate-number reassignment preserves the bill's identity and financial links; it does not cancel or reverse the bill.

The conflict scenarios are tracked in [docs/SYNC-CONFLICT-EDGE-CASES.md](docs/SYNC-CONFLICT-EDGE-CASES.md). Run `pnpm test` for the database-free sync regression suite. The real two-device database concurrency test is part of `pnpm test:integration` and requires PostgreSQL as described above.
 
## Excel exports and weekly backups

Workspace owners can download all data from **Settings → Excel export & weekly backup**.

The `.xlsx` workbook includes:

- every store collection;
- separate invoice and purchase line sheets;
- team details and audit history;
- pending device changes;
- a lossless JSON cache snapshot, split into ordered parts on the **Backup snapshot** sheet.

Long values in the readable sheets are abbreviated to fit Excel's cell limit; the snapshot retains the full value.

**Reminder behavior**

- A first backup is prompted immediately; after a download is requested, the next reminder is due seven days later.
- Postponing or closing the prompt delays it by one hour.
- Reminder dates are saved per workspace and owner in this browser, and checked while the app is open and when it regains focus.
- The browser controls the final save location and may ask permission. The app cannot verify a completed save or run downloads when closed.
- If a download is cancelled or blocked, retry from Settings.

> Workbooks are downloadable copies only. There is currently no Excel restore/import flow. 

## Further reading

- [Workspace operation](docs/WORKSPACE.md) — offline queues and permissions.
- [Sync conflict edge cases](docs/SYNC-CONFLICT-EDGE-CASES.md) — regression matrix for independent changes, conflicts, retries, and duplicate bill references.
# sialkotfabrics
# sialkotfabrics
# sialkotfabrics
