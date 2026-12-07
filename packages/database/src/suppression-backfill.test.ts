import { describe, expect, test } from "bun:test"
import { db } from "./index"
import { createTestDomain } from "./test-address-checks"
import { skipWithoutPostgres } from "./test-postgres"
import { createTestWorkspace } from "./test-workspace"

/**
 * The data part of the migration that made bounces account-wide, run against rows shaped as they
 * were before it, inside a transaction that rolls back. The index it creates exists already, so
 * that statement is left out.
 */

const MIGRATION_PATH = new URL(
  "../prisma/migrations/20261204130000_address_checks_and_blocks/migration.sql",
  import.meta.url,
)

// The first line of the backfill, after the schema changes Prisma generated.
const BACKFILL_MARKER = "-- Every stored suppression came from"

/** Thrown to roll the transaction back, carrying what it read before. */
class Rollback extends Error {
  constructor(
    readonly suppressions: unknown[],
    readonly contacts: unknown[],
  ) {
    super("Rolled back")
  }
}

async function readBackfillStatements() {
  const sql = await Bun.file(MIGRATION_PATH).text()
  const backfill = sql.slice(sql.indexOf(BACKFILL_MARKER))

  return backfill
    .split(";\n")
    .map(statement =>
      statement
        .split("\n")
        .filter(line => !line.startsWith("--"))
        .join("\n")
        .trim(),
    )
    .filter(
      statement =>
        statement !== "" &&
        !["BEGIN", "COMMIT"].includes(statement) &&
        !statement.startsWith("CREATE UNIQUE INDEX"),
    )
}

describe.skipIf(skipWithoutPostgres)("the account-wide bounce backfill", () => {
  test("keeps one account-wide row per bounced address, and leaves complaints and pending contacts as they were", async () => {
    await using first = await createTestWorkspace()
    await using second = await createTestWorkspace()
    await using third = await createTestWorkspace()
    const statements = await readBackfillStatements()
    const bounced = `reader@${createTestDomain()}`
    const complained = `writer@${createTestDomain()}`
    const ids = [first.workspace.id, second.workspace.id, third.workspace.id]

    const result = await db
      .$transaction(async transaction => {
        await transaction.suppression.createMany({
          data: [
            {
              workspaceId: first.workspace.id,
              email: bounced,
              reason: "bounce",
              createdAt: new Date("2026-11-01T00:00:00Z"),
            },
            {
              workspaceId: second.workspace.id,
              email: bounced,
              reason: "bounce",
              createdAt: new Date("2026-11-02T00:00:00Z"),
            },
            { workspaceId: first.workspace.id, email: complained, reason: "complaint" },
          ],
        })
        await transaction.contact.createMany({
          data: [
            { workspaceId: second.workspace.id, email: bounced, status: "active" },
            { workspaceId: first.workspace.id, email: bounced, status: "unsubscribed" },
            { workspaceId: third.workspace.id, email: bounced, status: "pending" },
          ],
        })

        for (const statement of statements) await transaction.$executeRawUnsafe(statement)

        const suppressions = await transaction.suppression.findMany({
          where: { email: { in: [bounced, complained] } },
          orderBy: { email: "asc" },
        })
        const contacts = await transaction.contact.findMany({
          where: { email: bounced, workspaceId: { in: ids } },
          orderBy: { status: "asc" },
        })
        throw new Rollback(suppressions, contacts)
      })
      .catch((error: unknown) => {
        if (error instanceof Rollback) return error
        throw error
      })

    expect(result.suppressions).toEqual([
      expect.objectContaining({
        email: bounced,
        reason: "bounce",
        workspaceId: null,
        sourceWorkspaceId: first.workspace.id,
      }),
      expect.objectContaining({
        email: complained,
        reason: "complaint",
        workspaceId: first.workspace.id,
        sourceWorkspaceId: first.workspace.id,
      }),
    ])
    expect(result.contacts).toHaveLength(3)
    expect(result.contacts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ workspaceId: first.workspace.id, status: "unsubscribed" }),
        expect.objectContaining({ workspaceId: second.workspace.id, status: "bounced" }),
        expect.objectContaining({ workspaceId: third.workspace.id, status: "pending" }),
      ]),
    )
    expect(await db.suppression.count({ where: { email: { in: [bounced, complained] } } })).toBe(0)
  })
})
