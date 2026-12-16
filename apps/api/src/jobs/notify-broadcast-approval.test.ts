import { describe, expect, test } from "bun:test"
import { db, requireRow } from "@chute/database"
import { broadcasts } from "@chute/database/schema"
import { skipWithoutPostgres } from "@chute/database/test-postgres"
import { createTestWorkspace } from "@chute/database/test-workspace"
import type { AlertSender } from "../lib/alerts"
import { getBroadcastUrl, notifyBroadcastApproval } from "./notify-broadcast-approval"

/** A channel that keeps what it was sent, or refuses everything. */
function createFakeSender(refuses = false) {
  const texts: string[] = []
  const sender: AlertSender = {
    name: "Fake",
    send: async text => {
      if (refuses) throw new Error("The channel is down")
      texts.push(text)
    },
  }

  return { sender, texts }
}

describe.skipIf(skipWithoutPostgres)("notifyBroadcastApproval", () => {
  test("posts the subject and the approval link of a broadcast awaiting approval", async () => {
    await using fixture = await createTestWorkspace()
    const { id: workspaceId, slug } = fixture.workspace
    const broadcast = requireRow(
      await db
        .insert(broadcasts)
        .values({ workspaceId, subject: "Issue 1", body: "Hello", status: "awaiting_approval" })
        .returning(),
    )
    const { sender, texts } = createFakeSender()

    await notifyBroadcastApproval({ workspaceId, broadcastId: broadcast.id }, [sender])

    expect(texts).toEqual([
      `Test workspace: the broadcast "Issue 1" waits for approval.\n${getBroadcastUrl(slug, broadcast.id)}`,
    ])
    expect(getBroadcastUrl(slug, broadcast.id)).toEndWith(`/${slug}/broadcasts/${broadcast.id}`)
  })

  test("stays quiet for a broadcast that left the queue for approval", async () => {
    await using fixture = await createTestWorkspace()
    const workspaceId = fixture.workspace.id
    const broadcast = requireRow(
      await db
        .insert(broadcasts)
        .values({ workspaceId, subject: "Issue 1", body: "Hello", status: "draft" })
        .returning(),
    )
    const { sender, texts } = createFakeSender()

    await notifyBroadcastApproval({ workspaceId, broadcastId: broadcast.id }, [sender])

    expect(texts).toEqual([])
  })

  test("throws to retry when every channel refused the notice", async () => {
    await using fixture = await createTestWorkspace()
    const workspaceId = fixture.workspace.id
    const broadcast = requireRow(
      await db
        .insert(broadcasts)
        .values({ workspaceId, subject: "Issue 1", body: "Hello", status: "awaiting_approval" })
        .returning(),
    )
    const { sender } = createFakeSender(true)

    const error = await notifyBroadcastApproval({ workspaceId, broadcastId: broadcast.id }, [
      sender,
    ]).catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(Error)
  })
})
