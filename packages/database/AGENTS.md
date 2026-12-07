# packages/database: Prisma client, models and migrations

Prisma 7 with the `prisma-client` generator and `@prisma/adapter-pg`. The generated client lands in `src/generated/` (gitignored), and `bun install` runs `db:generate`. `prisma.config.ts` loads `.env` from the monorepo root.

## What lives here

- `prisma/models/`: one `.prisma` file per area. `prisma/schema.prisma` holds only the generator and the datasource.
- `src/ids.ts`: every primary key is a prefixed id (`ws_…`, `key_…`, `msg_…`) that a client extension fills in. A new model needs a prefix in `PREFIXES`, or its first `create` throws.
- `src/workspaces.ts` and `src/api-keys.ts`: the queries for workspaces and API keys. The rules they apply (slug format, scopes, token hashing) live in `@chute/core`, which cannot import this package.
- `src/seed.ts` (`bun run db:seed`): creates the `local` workspace if missing, with a sender and a domain per stream, and a new API key, and prints the token once. Run it again for another key. The root `db:seed` then runs `apps/api/scripts/seed-demo.ts`, which needs Better Auth to create the demo account.
- `src/seed-messages.ts` (`bun run db:seed:messages`): 90 days of made-up mail and SES events in the `local` workspace on both streams, and an SES account snapshot per stream, so the overview and the messages log have data. A run replaces the last run's messages. Every address is on a reserved domain.
- `src/blocks.ts`, `src/address-checks.ts`: the account-level tables. `Block` (manual blocks and allows of an address or a domain), `DisposableDomain` and `MailHostCheck` have no `workspaceId`, and neither does a `Suppression` row for a hard bounce. `src/suppression-checks.ts` answers which suppression covers an address in a workspace, its own or an account-wide one.
- `src/broadcast-sends.ts`: a broadcast's send. Who it reaches (`planBroadcastRecipients`), the frozen list of one message per recipient (`freezeBroadcast`), and the order the sender takes the copies in. Its rules are in `apps/api/AGENTS.md`, "Broadcasts".
- `src/segments.ts`: saved segments and the SQL a segment's tree compiles to. Its rules live in `@chute/core/segments`.
- `src/test-address-checks.ts`: `createTestDomain` gives a unique domain under `.example`, and `createTestBlock` (a block, or an allow) and `createTestDisposableDomain` add rows a test deletes with `await using`. A test that blocks or lists a domain uses its own domain, since these rows affect every workspace.
- `src/test-messages.ts`: `createTestMessage` writes a message and its events straight to the tables for a test of the log or the overview.

## Migrations (never `db push`)

- Every schema change ships as a migration under `prisma/migrations/`, reviewed in the PR. `prisma db push` refuses any change carrying a data-loss warning (every new unique constraint carries one) and silently reverts DDL when an older schema runs against a newer database. Never hand-apply DDL.
- **Read a generated migration before committing it.** A stray line in `migration.sql` fails `migrate deploy`, which records the migration as failed until someone repairs `_prisma_migrations` by hand.
- **The local Postgres is shared by every worktree.** `db:migrate` (`migrate dev`) offers to reset the database when it finds drift, which deletes every agent's data. Never answer yes. `db:deploy` never resets, so prefer it to apply a migration someone else wrote.
- A partial index lives only in the migration SQL: Prisma cannot express `WHERE` on an index, so `migrate diff` neither creates nor drops it.

## New model

1. Add the model to a file in `prisma/models/`, and give it an id prefix in `src/ids.ts`.
2. Run `bun run db:migrate` to create the migration, then read it.
3. Commit `prisma/migrations/<name>/migration.sql` with the schema change. CI applies every migration to an empty database with `db:deploy`.

## Tests

A suite that needs Postgres imports `skipWithoutPostgres` from `src/test-postgres.ts` and passes it to `test.skipIf`. Without a database it skips locally and fails in CI. `bunfig.toml` preloads `src/test-preload.ts`, which points a clean clone at the Compose database.

Every worktree shares that database, so a test writes under its own workspace from `createTestWorkspace` (`src/test-workspace.ts`), declared with `await using`. Deleting the workspace at the end of the test cascades to every row the test wrote, and also deletes the account-wide suppressions its bounces created.

A helper that adds rows to the workspace passes them as the setup callback, `createTestWorkspace(async fixture => { ... })`, so a failed setup still deletes the workspace. A run killed partway disposes of nothing, so `test-postgres.ts` deletes workspaces with a `test-<uuid>` slug and people with a `test-<uuid>@example.com` address that are over an hour old at the start of every run.
