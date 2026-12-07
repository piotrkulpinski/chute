/**
 * Runs before every test file. A clean clone has no `.env`, and `env.ts` refuses to load without
 * a `DATABASE_URL`, so the tests fall back to the Postgres that `docker-compose.yml` starts. When
 * nothing listens there, the Postgres suites skip (see `test-postgres.ts`).
 */
// oxlint-disable-next-line node/no-process-env
process.env.DATABASE_URL ??= "postgresql://chute:chute@localhost:6970/chute"
