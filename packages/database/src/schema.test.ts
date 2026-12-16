import { expect, test } from "bun:test"
import { eq } from "drizzle-orm"
import { db, requireRow } from "./index"
import { consents, contacts, subscriptions, topics } from "./schema"
import { skipWithoutPostgres } from "./test-postgres"
import { createTestWorkspace } from "./test-workspace"

test.skipIf(skipWithoutPostgres)(
  "a subscription must share its workspace with both the topic and the contact",
  async () => {
    await using first = await createTestWorkspace()
    await using second = await createTestWorkspace()
    const workspaceId = first.workspace.id
    const { id: contactId } = requireRow(
      await db.insert(contacts).values({ workspaceId, email: "reader@example.com" }).returning(),
    )
    const { id: topicId } = requireRow(
      await db
        .insert(topics)
        .values({ workspaceId: second.workspace.id, key: "news", name: "News", kind: "marketing" })
        .returning(),
    )
    for (const id of [workspaceId, second.workspace.id]) {
      const failure = await db
        .insert(subscriptions)
        .values({ workspaceId: id, contactId, topicId, status: "subscribed", source: "api" })
        .then(
          () => undefined,
          (error: unknown) => error,
        )
      expect(failure).toMatchObject({ cause: { code: "23503" } })
    }
  },
)

test.skipIf(skipWithoutPostgres)(
  "deleting a contact preserves its consent and workspace",
  async () => {
    await using fixture = await createTestWorkspace()
    const workspaceId = fixture.workspace.id
    const email = "reader@example.com"
    const { id: contactId } = requireRow(
      await db.insert(contacts).values({ workspaceId, email }).returning(),
    )
    const { id } = requireRow(
      await db
        .insert(consents)
        .values({ workspaceId, contactId, email, method: "api", topicKeys: [] })
        .returning(),
    )
    await db.delete(contacts).where(eq(contacts.id, contactId))
    expect(requireRow(await db.select().from(consents).where(eq(consents.id, id)))).toMatchObject({
      contactId: null,
      workspaceId,
      email,
    })
  },
)
