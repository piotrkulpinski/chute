import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { db, requireRow } from "@chute/database"
import {
  consents,
  contacts,
  messages,
  subscriptions,
  suppressions,
  topics,
  workspaces,
} from "@chute/database/schema"
import { createTestDisposableDomain } from "@chute/database/test-address-checks"
import { skipWithoutPostgres } from "@chute/database/test-postgres"
import { and, eq } from "drizzle-orm"
import { startTestJobs, stopTestJobs } from "../lib/test-jobs"
import { createTestKey, requestApp } from "../test-api"
import { createSubscribeClient } from "../test-subscribe"

const EMAIL = "reader@example.com"

const EVIDENCE = {
  ipAddress: "203.0.113.7",
  userAgent: "Mozilla/5.0",
  pageUrl: "https://example.com/newsletter",
}

async function countMessages(workspaceId: string) {
  return await db.$count(messages, eq(messages.workspaceId, workspaceId))
}

describe.skipIf(skipWithoutPostgres)("POST /contacts/subscribe", () => {
  beforeAll(async () => {
    await startTestJobs()
  })

  afterAll(async () => {
    await stopTestJobs()
  })

  test("refuses a workspace without a public domain or a sender, and stores nothing", async () => {
    await using client = await createSubscribeClient()
    await db
      .update(workspaces)
      .set({ publicDomain: null })
      .where(eq(workspaces.id, client.workspaceId))

    const response = await client.subscribe({ email: EMAIL, topics: ["newsletter"] })

    expect(response.status).toBe(400)
    expect(await db.$count(contacts, eq(contacts.workspaceId, client.workspaceId))).toBe(0)
  })

  test("refuses an unknown or deleted topic, and stores nothing", async () => {
    await using client = await createSubscribeClient()
    await db
      .update(topics)
      .set({ deletedAt: new Date() })
      .where(and(eq(topics.workspaceId, client.workspaceId), eq(topics.key, "weekly-report")))

    const unknown = await client.subscribe({ email: EMAIL, topics: ["newsletter", "missing"] })
    const deleted = await client.subscribe({ email: EMAIL, topics: ["weekly-report"] })

    expect(unknown.status).toBe(400)
    expect(deleted.status).toBe(400)
    expect(await db.$count(contacts, eq(contacts.workspaceId, client.workspaceId))).toBe(0)
  })

  test("answers 422 for an address the checks refuse, and stores nothing", async () => {
    await using client = await createSubscribeClient()
    await using disposable = await createTestDisposableDomain()

    const throwaway = await client.subscribe({ email: `reader@${disposable.domain}` })
    const noMailHost = await client.subscribe({ email: "reader@nowhere.invalid" })

    expect(throwaway.status).toBe(422)
    expect(throwaway.body).toMatchObject({
      code: "ADDRESS_REJECTED",
      data: { reason: "disposable" },
    })
    expect(noMailHost.status).toBe(422)
    expect(await db.$count(contacts, eq(contacts.workspaceId, client.workspaceId))).toBe(0)
    expect(await db.$count(consents, eq(consents.workspaceId, client.workspaceId))).toBe(0)
    expect(await countMessages(client.workspaceId)).toBe(0)
  })

  test("refuses evidence that is no IP address or URL", async () => {
    await using client = await createSubscribeClient()

    const badIp = await client.subscribe({ email: EMAIL, ipAddress: "localhost" })
    const badPage = await client.subscribe({ email: EMAIL, pageUrl: "newsletter" })

    expect(badIp.status).toBe(400)
    expect(badPage.status).toBe(400)
  })

  test("answers 403 to a key without the contacts scope", async () => {
    await using client = await createSubscribeClient()
    const { token } = await createTestKey(client.workspaceId, ["send"])

    const response = await requestApp(
      `/v1/workspaces/${client.workspace.slug}/contacts/subscribe`,
      { method: "POST", token, body: { email: EMAIL } },
    )

    expect(response.status).toBe(403)
  })

  test("sends no confirmation to an address suppressed after a bounce or a complaint", async () => {
    await using client = await createSubscribeClient()
    await db.insert(suppressions).values([
      { workspaceId: client.workspaceId, email: EMAIL, reason: "complaint" },
      { workspaceId: client.workspaceId, email: "bounced@example.com", reason: "bounce" },
    ])

    const complained = await client.subscribe({ email: EMAIL, topics: ["newsletter"] })
    const bounced = await client.subscribe({ email: "bounced@example.com" })

    for (const response of [complained, bounced]) {
      expect(response.status).toBe(200)
      expect(response.body).toEqual({ result: "suppressed", contact: null, messageId: null })
    }
    expect(await countMessages(client.workspaceId)).toBe(0)
    expect(await db.$count(consents, eq(consents.workspaceId, client.workspaceId))).toBe(0)
  })

  test("sends no email to an active contact already subscribed to every topic", async () => {
    await using client = await createSubscribeClient()
    const contact = requireRow(
      await db
        .insert(contacts)
        .values({ workspaceId: client.workspaceId, email: EMAIL })
        .returning(),
    )
    const newsletter = requireRow(
      await db
        .select()
        .from(topics)
        .where(and(eq(topics.workspaceId, client.workspaceId), eq(topics.key, "newsletter")))
        .limit(1),
    )
    await db.insert(subscriptions).values({
      workspaceId: client.workspaceId,
      contactId: contact.id,
      topicId: newsletter.id,
      status: "subscribed",
      source: "api",
    })

    const response = await client.subscribe({
      email: EMAIL,
      topics: ["newsletter", "weekly-report"],
    })

    expect(response.body).toMatchObject({
      result: "already_subscribed",
      contact: { id: contact.id },
      messageId: null,
    })
    expect(await countMessages(client.workspaceId)).toBe(0)
  })

  test("creates a pending contact and queues a branded confirmation email", async () => {
    await using client = await createSubscribeClient()

    const response = await client.subscribe({
      email: "Reader@Example.com",
      firstName: "Ada",
      source: "newsletter-form",
      topics: ["newsletter", "newsletter"],
      ...EVIDENCE,
    })

    expect(response.status).toBe(200)
    expect(response.body).toMatchObject({
      result: "pending_confirmation",
      contact: { email: EMAIL, status: "pending" },
    })
    const message = requireRow(
      await db
        .select()
        .from(messages)
        .where(eq(messages.id, response.body.messageId ?? ""))
        .limit(1),
    )
    expect(message).toMatchObject({
      to: EMAIL,
      from: "Example News <news@example.com>",
      subject: "Confirm your subscription to Example News",
      templateKey: "confirm-subscription",
      status: expect.stringMatching(/^(queued|sent)$/),
    })
    expect(message.html).toContain(`https://${client.publicDomain}/confirm/`)
    expect(message.html).toContain("#0f766e")
    const consent = requireRow(
      await db.select().from(consents).where(eq(consents.workspaceId, client.workspaceId)).limit(1),
    )
    expect(consent).toMatchObject({ topicKeys: ["newsletter"], ...EVIDENCE, confirmedAt: null })
  })

  test("sends one confirmation an hour when a form is submitted again with any topics", async () => {
    await using client = await createSubscribeClient()

    const first = await client.subscribe({ email: EMAIL, topics: ["newsletter"] })
    const sameTopics = await client.subscribe({ email: EMAIL, topics: ["newsletter"] })
    const otherTopics = await client.subscribe({
      email: EMAIL,
      topics: ["newsletter", "weekly-report"],
    })

    expect(first.body.messageId).not.toBeNull()
    for (const response of [sameTopics, otherTopics]) {
      expect(response.body).toMatchObject({ result: "pending_confirmation", messageId: null })
    }
    expect(await countMessages(client.workspaceId)).toBe(1)
    expect(await db.$count(consents, eq(consents.workspaceId, client.workspaceId))).toBe(3)
  })

  test("asks an unsubscribed contact to confirm and keeps it unsubscribed until then", async () => {
    await using client = await createSubscribeClient()
    await db
      .insert(contacts)
      .values({ workspaceId: client.workspaceId, email: EMAIL, status: "unsubscribed" })

    const response = await client.subscribe({ email: EMAIL, topics: ["newsletter"] })

    expect(response.body).toMatchObject({
      result: "pending_confirmation",
      contact: { status: "unsubscribed" },
    })
    expect(await countMessages(client.workspaceId)).toBe(1)
  })

  test("asks an active contact to confirm a topic it lacks and keeps it active", async () => {
    await using client = await createSubscribeClient()
    await db.insert(contacts).values({ workspaceId: client.workspaceId, email: EMAIL })

    const response = await client.subscribe({ email: EMAIL, topics: ["newsletter"] })

    expect(response.body).toMatchObject({
      result: "pending_confirmation",
      contact: { status: "active" },
    })
  })
})

describe.skipIf(skipWithoutPostgres)("POST /contacts/subscribe without double opt-in", () => {
  beforeAll(async () => {
    await startTestJobs()
  })

  afterAll(async () => {
    await stopTestJobs()
  })

  async function getTopicStatuses(contactId: string) {
    const rows = await db
      .select({ status: subscriptions.status, source: subscriptions.source, topic: topics.key })
      .from(subscriptions)
      .innerJoin(topics, eq(subscriptions.topicId, topics.id))
      .where(eq(subscriptions.contactId, contactId))
    return Object.fromEntries(rows.map(row => [row.topic, `${row.status}:${row.source}`]))
  }

  test("subscribes a new address at once with api consent and sends no email", async () => {
    await using client = await createSubscribeClient()

    const response = await client.subscribe({
      email: "Reader@Example.com",
      firstName: "Ada",
      source: "newsletter-form",
      topics: ["newsletter"],
      doubleOptIn: false,
      ...EVIDENCE,
    })

    expect(response.status).toBe(200)
    expect(response.body).toMatchObject({
      result: "subscribed",
      contact: { email: EMAIL, status: "active" },
      messageId: null,
    })
    const contactId = response.body.contact?.id ?? ""
    expect(await getTopicStatuses(contactId)).toEqual({ newsletter: "subscribed:api" })
    const consent = requireRow(
      await db.select().from(consents).where(eq(consents.contactId, contactId)).limit(1),
    )
    expect(consent).toMatchObject({
      method: "api",
      topicKeys: ["newsletter"],
      emailedAt: null,
      ...EVIDENCE,
    })
    expect(consent.confirmedAt).toEqual(consent.requestedAt)
    expect(await countMessages(client.workspaceId)).toBe(0)
  })

  test("activates a pending contact at once", async () => {
    await using client = await createSubscribeClient()
    await client.subscribe({ email: EMAIL, topics: ["newsletter"] })

    const response = await client.subscribe({
      email: EMAIL,
      topics: ["newsletter"],
      doubleOptIn: false,
    })

    expect(response.body).toMatchObject({ result: "subscribed", contact: { status: "active" } })
    expect(await getTopicStatuses(response.body.contact?.id ?? "")).toEqual({
      newsletter: "subscribed:api",
    })
  })

  test("adds a topic to an active contact at once", async () => {
    await using client = await createSubscribeClient()
    await db.insert(contacts).values({ workspaceId: client.workspaceId, email: EMAIL })

    const response = await client.subscribe({
      email: EMAIL,
      topics: ["newsletter"],
      doubleOptIn: false,
    })

    expect(response.body).toMatchObject({ result: "subscribed", messageId: null })
    expect(await countMessages(client.workspaceId)).toBe(0)
  })

  test("answers already_subscribed to an active, subscribed contact and stores nothing", async () => {
    await using client = await createSubscribeClient()
    await client.subscribe({ email: EMAIL, topics: ["newsletter"], doubleOptIn: false })

    const response = await client.subscribe({
      email: EMAIL,
      topics: ["newsletter"],
      doubleOptIn: false,
    })

    expect(response.body).toMatchObject({ result: "already_subscribed", messageId: null })
    expect(await db.$count(consents, eq(consents.workspaceId, client.workspaceId))).toBe(1)
  })

  test("answers suppressed for a suppressed address and stores nothing", async () => {
    await using client = await createSubscribeClient()
    await db
      .insert(suppressions)
      .values({ workspaceId: client.workspaceId, email: EMAIL, reason: "complaint" })

    const response = await client.subscribe({
      email: EMAIL,
      topics: ["newsletter"],
      doubleOptIn: false,
    })

    expect(response.body).toEqual({ result: "suppressed", contact: null, messageId: null })
    expect(await db.$count(contacts, eq(contacts.workspaceId, client.workspaceId))).toBe(0)
    expect(await db.$count(consents, eq(consents.workspaceId, client.workspaceId))).toBe(0)
  })

  test("answers 422 for an address the checks refuse, and stores nothing", async () => {
    await using client = await createSubscribeClient()

    const response = await client.subscribe({
      email: "reader@nowhere.invalid",
      doubleOptIn: false,
    })

    expect(response.status).toBe(422)
    expect(await db.$count(contacts, eq(contacts.workspaceId, client.workspaceId))).toBe(0)
  })

  test("asks a contact that opted out or bounced to confirm, and keeps its status", async () => {
    await using client = await createSubscribeClient()
    for (const status of ["unsubscribed", "complained", "bounced"] as const) {
      // Unique, since another suite's bounce suppresses an address in every workspace.
      const email = `${status}-${crypto.randomUUID()}@example.com`
      await db.insert(contacts).values({ workspaceId: client.workspaceId, email, status })

      const response = await client.subscribe({
        email,
        topics: ["newsletter"],
        doubleOptIn: false,
      })

      expect(response.body).toMatchObject({ result: "pending_confirmation", contact: { status } })
      expect(response.body.messageId).not.toBeNull()
    }
    expect(await db.$count(subscriptions, eq(subscriptions.workspaceId, client.workspaceId))).toBe(
      0,
    )
  })

  test.each(["active", "pending"] as const)(
    "asks a %s contact that unsubscribed from a topic named to confirm",
    async status => {
      await using client = await createSubscribeClient()
      const contact = requireRow(
        await db
          .insert(contacts)
          .values({ workspaceId: client.workspaceId, email: EMAIL, status })
          .returning(),
      )
      const newsletter = requireRow(
        await db
          .select()
          .from(topics)
          .where(and(eq(topics.workspaceId, client.workspaceId), eq(topics.key, "newsletter")))
          .limit(1),
      )
      await db.insert(subscriptions).values({
        workspaceId: client.workspaceId,
        contactId: contact.id,
        topicId: newsletter.id,
        status: "unsubscribed",
        source: "one_click",
      })

      const response = await client.subscribe({
        email: EMAIL,
        topics: ["newsletter"],
        doubleOptIn: false,
      })

      expect(response.body).toMatchObject({ result: "pending_confirmation", contact: { status } })
      expect(await getTopicStatuses(contact.id)).toEqual({ newsletter: "unsubscribed:one_click" })
    },
  )
})
