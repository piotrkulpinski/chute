import { deepStrictEqual } from "node:assert"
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

// A malformed result must fail even when local runs can skip an unreachable database.
const POSTGRES_READY = await db.execute<{ answer: number }>(sql`SELECT 1::int AS answer`).then(
  ({ rows }) => {
    deepStrictEqual(rows, [{ answer: 1 }])
    return true
  },
  () => false,
)

if (!POSTGRES_READY && env.CI) {
  throw new Error("Postgres is unreachable. Start the service container to run the tests in CI.")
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

if (POSTGRES_READY) await deleteStaleTestRows()

export const skipWithoutPostgres = !POSTGRES_READY
