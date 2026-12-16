# Chute: agent guidelines

Chute is a self-hosted email platform for the maintainer's apps. It sends transactional email and newsletters through Amazon SES, stores contacts and consent, and shows deliverability data. Every operation is reachable through an API and an MCP server, and a human approves anything that reaches a list. It is an internal tool first, kept clean enough to open-source later: no hardcoded workspaces, domains or AWS accounts.

**Read the design before changing behaviour.** The design and the phase plans are kept outside this repo, in a private repo. Never copy them, or anything else naming people, accounts, hosts or machines, into this repo: it will be public one day.

## Workflow

- **One milestone is one branch and one PR** against `main`, opened ready (not draft). A milestone that depends on unmerged work stacks on the previous milestone's branch.
- **Every PR gets a fresh review** against the plan and the design. Findings are fixed on the same branch, then the full `polish` skill runs on the final head. A PR is reported done only when the verification checklist below passes locally and in CI.
- **Nobody merges but the maintainer.**
- **No production access**: no deploys, no AWS calls, no DNS or Cloudflare changes, no Dokploy writes, no production databases. SES is faked in tests and in local dev.
- **No secret on disk.** Local env files hold only local Postgres URLs and generated dev values.
- **Copy the patterns of the `highseat/highseat` monorepo**, where the `@underpin/*` packages live (its `AGENTS.md` files, `packages/database`, `apps/api`, `apps/web`, the tooling). Leave out what only that product needs: ClickHouse, Stripe, the tracker, the marketing site, OpenTelemetry exporters.
- **A generic component `@underpin/ui` lacks** is built in `apps/web/src/components/upstream/`, with a comment naming its target in the library, and proposed as a draft PR to `highseat/highseat` touching only `packages/ui`. Never wait on that PR.
- **Shipped text** (README, docs, UI copy, commit messages, PR bodies) follows the `writing-style` skill. No em dashes anywhere, code comments included.

## Project structure

Read a directory's `AGENTS.md` (marked `*`) before working there.

```
apps/
  api/ *        Hono server: the API (oRPC with OpenAPI), the MCP server, public routes on
                workspace domains, the SQS event consumer, pg-boss workers
  web/ *        Vite and React SPA, the web app
packages/
  core/         Domain logic every surface shares
  database/ *   Drizzle queries, schema, migrations
  layouts/      React Email layout per workspace
  tsconfig/     The TypeScript base every workspace extends, from `@underpin/config`
```

## Tech stack

Turborepo and Bun workspaces (never npm). Hono, oRPC, Better Auth, pg-boss. React 19, TanStack Router (file-based), Query and Table. PostgreSQL 17 with Drizzle ORM and `pg`. Oxlint and Oxfmt, TypeScript 7. Bun runs the API in dev and in production.

## Commands

`bun run check-types`, `bun run lint`, `bun run format`, `bun test`, `bun run lint:checks` (the `underpin-checks` in `underpin.config.ts`), `bun run lint:knip` (unused files, exports and dependencies). Database: `db:generate` (write a migration from schema changes), `db:migrate` (create and apply a migration in dev), `db:deploy` (apply committed migrations), `db:seed` (a local workspace, an API key with its token printed once, and the demo account), `db:seed:demo` (recreates the demo account `demo@example.com` with password `demo1234` and prints a current two-factor code), `db:seed:messages` (90 days of made-up mail for the overview and the messages log), `db:studio`.

## Running the app

The plain checkout runs on fixed ports: **API 6971, web app 6973**. Where `devport` (a local port allocator) is installed, each linked worktree gets its own block of ports from it. The apps read `API_PORT` and `WEB_PORT` and fall back to the plain checkout's ports.

1. Run `devport` to print this checkout's URLs. If the web URL already answers, use that server and leave it alone.
2. Otherwise start one detached with `devport run`, which sets the ports and `BETTER_AUTH_URL`, then runs `bun run dev`: `nohup devport run > /tmp/dev-$(basename "$PWD").log 2>&1 & echo $! > /tmp/dev-$(basename "$PWD").pid; disown`.
3. Stop only the server you started, by its PID. Never kill by port, and never `pkill -f`: every worktree runs the same command line.

### Docker Compose

`docker-compose.yml` runs Postgres 17 at `localhost:6970` (user, password and database `chute`). It pins `name: chute` and the container name, so every worktree shares one stack and one volume, and a migration you apply is visible to every other agent. Never run `docker compose down -v`: it deletes everyone's data. A taken port usually means the stack is already running. Copy `.env.example` to `.env` for local values. Local settings belong in that root `.env`, which the apps read themselves: Turborepo passes a variable exported in the shell to the dev servers only when `turbo.json` lists it under `passThroughEnv`.

### Production image

`apps/api/Dockerfile` builds one image for the API and the web app: the API serves `apps/web/dist` after its own routes (`apps/api/src/lib/web-app.ts`). Its entrypoint applies migrations and starts the API with `bun` directly, because Turborepo's strict env mode would hide the container's variables. `docker-compose.prod.yml` runs it with its own Postgres on Dokploy. A machine that cannot pull `oven/bun` builds against a local Bun image by passing `--build-arg BUN_IMAGE=<tag>`. Never push an image or deploy from an agent.

## Code style

Oxfmt (`oxfmt.config.ts`) owns formatting and import order, and Oxlint (`oxlint.config.ts`) owns what a tool can check. The rules below are what a tool cannot see. When a file you touch breaks one, fix the file rather than matching it.

- **Declarations**: `function` for anything with a name, an arrow only as an inline callback. Named exports only. The sole `export default`s are the tool configs (Vite, Drizzle Kit, Oxlint, Oxfmt, Knip, `underpin-checks`).
- **Types**: `interface` for an object shape, `type` for unions, intersections and mapped types. `T[]`, never `Array<T>`. No `any`: take `unknown` and narrow. Props are an `interface` named `<Component>Props` right above the component.
- **Names**: full words (`error`, `response`, `context`, `options`, `index`), never `err`, `res`, `ctx`. A module-level constant is `SCREAMING_SNAKE`. A function is `camelCase` with a verb: `get*` always returns a value, `find*` may return nothing, `is*` and `has*` return a boolean, `format*` returns a string, `parse*` turns a string into a value.
- **Defaults**: `??`, not `||`, unless an empty string or zero must fall back too. Then write a one-line comment saying so above the disable.
- **Returns**: early returns for guards. A function typed `| undefined` ends in a bare `return`. A fire-and-forget promise is `void promise`.
- **Strings**: template literals, never `+`.
- **File order**: imports, types, constants and helpers, exported functions. A helper sits above its first caller. A module doc comment goes after the imports.
- **`process.env`**: only in an `env.ts` (per package, `@t3-oss/env-core` and Zod).
- **Tests**: beside their source as `<module>.test.ts`, run by `bun test`. A Postgres suite passes `skipWithoutPostgres` from `@chute/database/test-postgres`, which skips locally without a database and fails in CI.

### Comments

A comment must make sense a year from now to someone who never saw the change. It says what the code does and why, never how it got there.

- Full sentences, capitalised, ending in a period, placed above the subject. Trailing comments only on object properties, array entries and type members.
- No provenance: no issue IDs, PR numbers, dates or agent markers.
- No narrative: nothing about a prior state ("for now", "used to", "no longer", "not yet"). State the current behaviour and its reason.
- No commented-out code.
- A comment that restates the code is noise. Keep one that carries a non-obvious reason, an outside constraint or a trap.

## Verification checklist

Run these before calling any work done. CI runs the same set, with a Postgres service for the tests.

1. `bun run check-types`
2. `bun test`
3. `bun run format`, then confirm no diff
4. `bun run lint`, with no warnings left
5. `bun run lint:checks`
6. `bun run lint:knip`

## Monorepo packages

- Internal packages share the `@chute/*` scope and stay `private: true`. Shared packages meant for other apps go to `@underpin/*` instead.
- A package lists subpath imports in its `exports` (`@chute/core/product`).
- Packages use relative imports. The `~` alias (`./src/`) exists only in `apps/web`.
- **A rule two surfaces need lives in `@chute/core`**, one subpath per file, no root export. It imports no workspace package and no server code (`node:*`, `bun`), so the web app can read it. `oxlint.config.ts` enforces this.
- **The product's name is written once**, in `packages/core/src/product.ts`.
- A generic helper belongs upstream in `@underpin/utils`. Check it before writing one.

## Naming

**The tenant is a `Workspace`, and it has no other name.** One per sending app. `workspaces` in Postgres, `workspaceId` in TypeScript, "workspace" in the UI. Never `organization`, `org`, `team` or `project`. Every table has a `workspaceId` but `users` and the account-level ones: `Block`, `DisposableDomain`, `MailHostCheck`, and a `Suppression` or `SuppressionRemoval` row for a hard bounce, which covers every workspace.
