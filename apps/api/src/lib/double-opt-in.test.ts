import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { db } from "@chute/database"
import { skipWithoutPostgres } from "@chute/database/test-postgres"
import { createTestWorkspace } from "@chute/database/test-workspace"
import { DAY_MS } from "@underpin/utils"
import { createSubscribeClient } from "../test-subscribe"
import { confirmSubscription } from "./double-opt-in"
import { startTestJobs, stopTestJobs } from "./test-jobs"

const EMAIL = "reader@example.com"

/** A workspace with one pending request for the newsletter, and its confirmation token. */
async function createRequest() {
  const client = await createSubscribeClient()
  const response = await client.subscribe({ email: EMAIL, topics: ["newsletter"] })
  const token = await client.getConfirmToken(response.body.messageId ?? "")

  return { client, token, contactId: response.body.contact?.id ?? "" }
}

describe.skipIf(skipWithoutPostgres)("confirmSubscription", () => {
  beforeAll(async () => {
    await startTestJobs()
  })

  afterAll(async () => {
    await stopTestJobs()
  })

  test("refuses a tampered token and changes nothing", async () => {
    const { client, token, contactId } = await createRequest()
    await using _ = client
    const [payload = "", signature = ""] = token.split(".")
    const flipped = `${signature.slice(0, -1)}${signature.endsWith("A") ? "B" : "A"}`
    const forgedPayload = Buffer.from(
      JSON.stringify([1, "confirm", "cons_other", Math.floor(Date.now() / 1000) + 3600]),
    ).toString("base64url")

    for (const tampered of [`${payload}.${flipped}`, `${forgedPayload}.${signature}`, "junk"]) {
      expect(
        await confirmSubscription({ workspaceId: client.workspaceId, token: tampered }),
      ).toEqual({ result: "invalid" })
    }
    expect(await db.contact.findUniqueOrThrow({ where: { id: contactId } })).toMatchObject({
      status: "pending",
    })
  })

  test("refuses another workspace's token", async () => {
    const { client, token } = await createRequest()
    await using _ = client
    await using other = await createTestWorkspace()

    const result = await confirmSubscription({ workspaceId: other.workspace.id, token })

    expect(result).toEqual({ result: "invalid" })
  })

  test("refuses a token after 7 days and changes nothing", async () => {
    const { client, token, contactId } = await createRequest()
    await using _ = client

    const result = await confirmSubscription({
      workspaceId: client.workspaceId,
      token,
      now: new Date(Date.now() + 7 * DAY_MS + 1000),
    })

    expect(result).toEqual({ result: "expired" })
    expect(await db.contact.findUniqueOrThrow({ where: { id: contactId } })).toMatchObject({
      status: "pending",
    })
  })

  test("answers already_confirmed for a used link clicked after its expiry", async () => {
    const { client, token } = await createRequest()
    await using _ = client
    await confirmSubscription({ workspaceId: client.workspaceId, token })

    const result = await confirmSubscription({
      workspaceId: client.workspaceId,
      token,
      now: new Date(Date.now() + 8 * DAY_MS),
    })

    expect(result).toEqual({ result: "already_confirmed" })
  })

  test("answers expired, not invalid, once the cleanup deleted the contact", async () => {
    const { client, token, contactId } = await createRequest()
    await using _ = client
    await db.contact.delete({ where: { id: contactId } })

    const result = await confirmSubscription({
      workspaceId: client.workspaceId,
      token,
      now: new Date(Date.now() + 8 * DAY_MS),
    })

    expect(result).toEqual({ result: "expired" })
  })

  test("refuses a token whose address was suppressed after the request", async () => {
    const { client, token, contactId } = await createRequest()
    await using _ = client
    await db.suppression.create({
      data: { workspaceId: client.workspaceId, email: EMAIL, reason: "complaint" },
    })

    const result = await confirmSubscription({ workspaceId: client.workspaceId, token })

    expect(result).toEqual({ result: "suppressed" })
    expect(await db.subscription.count({ where: { contactId } })).toBe(0)
  })

  test("refuses a token whose contact was deleted", async () => {
    const { client, token, contactId } = await createRequest()
    await using _ = client
    await db.contact.delete({ where: { id: contactId } })

    const result = await confirmSubscription({ workspaceId: client.workspaceId, token })

    expect(result).toEqual({ result: "invalid" })
  })

  test("confirms once within 7 days and answers already_confirmed after", async () => {
    const { client, token, contactId } = await createRequest()
    await using _ = client

    const first = await confirmSubscription({
      workspaceId: client.workspaceId,
      token,
      now: new Date(Date.now() + 6 * DAY_MS),
    })
    const second = await confirmSubscription({ workspaceId: client.workspaceId, token })

    expect(first).toEqual({ result: "confirmed", contactId, topicKeys: ["newsletter"] })
    expect(second).toEqual({ result: "already_confirmed" })
    expect(await db.contact.findUniqueOrThrow({ where: { id: contactId } })).toMatchObject({
      status: "active",
    })
    expect(await db.subscription.findFirstOrThrow({ where: { contactId } })).toMatchObject({
      status: "subscribed",
      source: "confirmation",
    })
  })

  test("leaves a confirmed contact out of a later request's email", async () => {
    const { client, token } = await createRequest()
    await using _ = client
    await confirmSubscription({ workspaceId: client.workspaceId, token })

    const again = await client.subscribe({ email: EMAIL, topics: ["newsletter"] })

    expect(again.body).toMatchObject({ result: "already_subscribed", messageId: null })
  })
})
