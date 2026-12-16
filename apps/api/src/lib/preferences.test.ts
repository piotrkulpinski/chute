import { describe, expect, test } from "bun:test"
import { db } from "@chute/database"
import { contacts, subscriptions } from "@chute/database/schema"
import { skipWithoutPostgres } from "@chute/database/test-postgres"
import { eq } from "drizzle-orm"
import { createPublicClient } from "../test-public"
import { canSubscribe, savePreferences } from "./preferences"

describe("canSubscribe", () => {
  test("allows only a notification topic for an active contact", () => {
    expect(canSubscribe("active", "notification")).toBe(true)
    expect(canSubscribe("active", "marketing")).toBe(false)

    for (const status of ["pending", "unsubscribed", "complained", "bounced"]) {
      expect(canSubscribe(status, "notification")).toBe(false)
    }
  })
})

describe.skipIf(skipWithoutPostgres)("savePreferences", () => {
  test("turns nothing on when the contact opted out while the form was open", async () => {
    await using client = await createPublicClient()
    await db.insert(subscriptions).values({
      workspaceId: client.workspaceId,
      contactId: client.contact.id,
      topicId: client.report.id,
      status: "unsubscribed",
      source: "one_click",
    })
    // The page read the contact as active, then a complaint arrived before the save.
    const contactAsRead = { ...client.contact, status: "active" as const }
    await db
      .update(contacts)
      .set({ status: "complained" })
      .where(eq(contacts.id, client.contact.id))

    const result = await savePreferences({
      workspaceId: client.workspaceId,
      contact: contactAsRead,
      shownTopicIds: new Set([client.report.id]),
      subscribedTopicIds: new Set([client.report.id]),
    })

    expect(result).toBe("blocked")
    expect(await client.findSubscription(client.report.id)).toMatchObject({
      status: "unsubscribed",
    })
  })
})
