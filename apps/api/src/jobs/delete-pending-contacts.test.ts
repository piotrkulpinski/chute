import { describe, expect, test } from "bun:test"
import { db } from "@chute/database"
import { consents, contacts } from "@chute/database/schema"
import { skipWithoutPostgres } from "@chute/database/test-postgres"
import { insertTestRow, getTestRow } from "@chute/database/test-rows"
import { createTestWorkspace } from "@chute/database/test-workspace"
import { DAY_MS } from "@underpin/utils"
import { eq } from "drizzle-orm"
import { deletePendingContacts } from "./delete-pending-contacts"

describe.skipIf(skipWithoutPostgres)("deletePendingContacts", () => {
  test("deletes a pending contact after 7 days and keeps its consent row", async () => {
    await using fixture = await createTestWorkspace()
    const workspaceId = fixture.workspace.id
    const now = new Date()
    const eightDaysAgo = new Date(now.getTime() - 8 * DAY_MS)
    const sixDaysAgo = new Date(now.getTime() - 6 * DAY_MS)

    const stale = await insertTestRow(contacts, {
      workspaceId,
      email: "stale@example.com",
      status: "pending",
      createdAt: eightDaysAgo,
    })
    const consent = await insertTestRow(consents, {
      workspaceId,
      contactId: stale.id,
      email: stale.email,
      method: "double_opt_in",
      topicKeys: ["newsletter"],
      requestedAt: eightDaysAgo,
    })
    const recent = await insertTestRow(contacts, {
      workspaceId,
      email: "recent@example.com",
      status: "pending",
      createdAt: sixDaysAgo,
    })
    const confirmed = await insertTestRow(contacts, {
      workspaceId,
      email: "confirmed@example.com",
      createdAt: eightDaysAgo,
    })

    await deletePendingContacts(now)

    const remaining = await db
      .select({ id: contacts.id })
      .from(contacts)
      .where(eq(contacts.workspaceId, workspaceId))
    expect(remaining.map(contact => contact.id).toSorted()).toEqual(
      [recent.id, confirmed.id].toSorted(),
    )
    expect(await getTestRow(consents, eq(consents.id, consent.id))).toMatchObject({
      contactId: null,
      email: "stale@example.com",
    })
  })
})
