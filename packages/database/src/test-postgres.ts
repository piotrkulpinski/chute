import { HOUR_MS } from "@underpin/utils"
import { sql } from "drizzle-orm"
import { env } from "./env"
import { db } from "./index"

const STALE_AFTER_MS = HOUR_MS

/** The slug `createTestWorkspace` gives, `test-` and a UUID. */
const TEST_SLUG_PATTERN = "^test-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"

/** The address the API's `signUpTestPerson` gives, `test-` and a UUID at `example.com`. */
const TEST_EMAIL_PATTERN =
  "^test-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}@example\\.com$"

/**
 * The gate the Postgres integration suites share. They skip when nothing is listening, which
 * keeps `bun test` green for someone without Postgres running.
 *
 * In CI that silence would look like a pass with nothing asserted, so there an unreachable
 * Postgres is a failure.
 */
const isPostgresAlive = await db.execute(sql`SELECT 1`).then(
  () => true,
  () => false,
)

if (!isPostgresAlive && env.CI) {
  throw new Error(
    "Postgres is unreachable. In CI these tests must run, not skip: start the service container.",
  )
}

/**
 * Deletes the workspaces and the people that tests created over an hour ago. A run killed
 * partway never disposes of its fixtures, and the rows would pile up in the database every
 * worktree shares. The hour spares the runs still going in other worktrees, and the patterns
 * match only the names the fixtures generate, never a workspace someone made by hand.
 */
async function deleteStaleTestRows() {
  const cutoff = new Date(Date.now() - STALE_AFTER_MS)

  await db.execute(sql`
    DELETE FROM suppressions AS suppression
    USING workspaces AS workspace
    WHERE suppression.workspace_id IS NULL
      AND suppression.source_workspace_id = workspace.id
      AND workspace.slug ~ ${TEST_SLUG_PATTERN}
      AND workspace.created_at < ${cutoff}`)
  await db.execute(sql`
    DELETE FROM workspaces WHERE slug ~ ${TEST_SLUG_PATTERN} AND created_at < ${cutoff}`)
  await db.execute(sql`
    DELETE FROM users WHERE email ~ ${TEST_EMAIL_PATTERN} AND created_at < ${cutoff}`)
}

if (isPostgresAlive) await deleteStaleTestRows()

/** What a Postgres integration suite passes as `test`'s `skip` option. */
export const skipWithoutPostgres = !isPostgresAlive
