# packages/database: Drizzle, PostgreSQL and migrations

The application uses Drizzle with the `pg` driver. Bun loads the root `.env` for the database scripts.

## What lives here

- `src/schema.ts` defines the tables, enums, indexes and constraints. Pass plural snake_case table names to `snakeCase.table`. It maps camelCase TypeScript fields to snake_case columns. Use `instant` for timestamps.
- `src/ids.ts` defines the prefix of each primary key. Use `primaryId` on every table, including the Better Auth tables.
- Workspace queries return the explicit public selection in `src/workspaces.ts`. Only the signing code reads the secret. Only the image route reads image bytes.
- `src/workspaces.ts` and `src/api-keys.ts`: the queries for workspaces and API keys. The rules they apply (slug format, scopes, token hashing) live in `@chute/core`, which cannot import this package.
- `src/seed.ts` (`bun run db:seed`): creates the `local` workspace if missing, with a sender and a domain per stream, and a new API key, and prints the token once. Run it again for another key. The root `db:seed` then runs `apps/api/scripts/seed-demo.ts`, which needs Better Auth to create the demo account.
- `src/seed-messages.ts` (`bun run db:seed:messages`): 90 days of made-up mail and SES events in the `local` workspace on both streams, and an SES account snapshot per stream, so the overview and the messages log have data. A run replaces the last run's messages. Every address is on a reserved domain.
- `src/blocks.ts`, `src/address-checks.ts`: the account-level tables. `Block` (manual blocks and allows of an address or a domain), `DisposableDomain` and `MailHostCheck` have no `workspaceId`, and neither does a `Suppression` row for a hard bounce. `src/suppression-checks.ts` answers which suppression covers an address in a workspace, its own or an account-wide one.
- `src/broadcast-sends.ts`: a broadcast's send. Who it reaches (`planBroadcastRecipients`), the frozen list of one message per recipient (`freezeBroadcast`), and the order the sender takes the copies in. Its rules are in `apps/api/AGENTS.md`, "Broadcasts".
- `src/segments.ts`: saved segments and the SQL a segment's tree compiles to. Its rules live in `@chute/core/segments`.
- `src/test-address-checks.ts`: `createTestDomain` gives a unique domain under `.example`, and `createTestBlock` (a block, or an allow) and `createTestDisposableDomain` add rows a test deletes with `await using`. A test that blocks or lists a domain uses its own domain, since these rows affect every workspace.
- `src/test-messages.ts`: `createTestMessage` writes a message and its events straight to the tables for a test of the log or the overview.
- `src/test-rows.ts` provides typed inserts and lookups for tests that require a row. Keep queries that check for missing or duplicate rows explicit.
- `src/test-users.ts` creates a disposable user for actions that record who approved them.
- `src/test-topics.ts` creates a pair of topics with different subscription defaults. `getOnlySubscription` checks that the contact has exactly one subscription.

## Migrations

1. Edit the schema and run `bun run db:generate`. Review `migration.sql` and commit its timestamped folder in `drizzle/`, including `snapshot.json`.
2. Run `bun run db:deploy` on an isolated local database. The default Compose database is shared by all worktrees. Never reset it, run `drizzle-kit push`, or apply schema changes to a database another checkout still uses.
3. Run the tests on the migrated database. CI runs `drizzle-kit check` and compares the migrated database with the schema that Drizzle Kit exports.

A relation within a workspace includes the workspace id in its foreign key. For optional relations, add the column list to the generated SQL, for example `ON DELETE SET NULL (contact_id)`. Drizzle Kit omits the list and would clear the required workspace id too. A broadcast keeps its segment id after segment deletion so a missing segment pauses delivery.

## Tests

A suite that needs Postgres imports `skipWithoutPostgres` from `src/test-postgres.ts` and passes it to `test.skipIf`. Without a database it skips locally and fails in CI. `bunfig.toml` preloads `src/test-preload.ts`, which points a clean clone at the Compose database.

Every worktree shares that database, so a test writes under its own workspace from `createTestWorkspace` (`src/test-workspace.ts`), declared with `await using`. Deleting the workspace at the end of the test cascades to every row the test wrote, and also deletes the account-wide suppressions its bounces created.

A helper that adds rows to the workspace passes them as the setup callback, `createTestWorkspace(async fixture => { ... })`, so a failed setup still deletes the workspace. A run killed partway disposes of nothing, so `test-postgres.ts` deletes workspaces with a `test-<uuid>` slug and people with a `test-<uuid>@example.com` address that are over an hour old at the start of every run.
