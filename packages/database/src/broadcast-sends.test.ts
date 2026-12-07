import { describe, expect, test } from "bun:test"
import { MINUTE_MS } from "@underpin/utils"
import {
  failStaleBroadcastAttempts,
  findNextBroadcastRetryAt,
  finishBroadcast,
  freezeBroadcast,
  getBroadcastDedupeKey,
  listDueBroadcastMessageIds,
  listDueBroadcasts,
  planBroadcastRecipients,
  releaseBroadcastMessage,
  UNCONFIRMED_SEND_REASON,
} from "./broadcast-sends"
import type { ContactStatus } from "./generated/client/enums"
import { db } from "./index"
import { createTestBlock, createTestDomain } from "./test-address-checks"
import { skipWithoutPostgres } from "./test-postgres"
import { createTestWorkspace } from "./test-workspace"

interface RecipientSeed {
  name: string
  status?: ContactStatus
  newsletter?: "subscribed" | "unsubscribed"
  /** Minutes after the first contact the contact signed up, so later ones sort first. */
  minute?: number
}

const START = new Date("2026-12-01T12:00:00Z")

function compareKeys(a: string | null, b: string | null) {
  return (a ?? "").localeCompare(b ?? "")
}

/**
 * A workspace with a marketing `newsletter` topic and contacts named by their local part, on a
 * domain of the test's own, each subscribed unless the seed says otherwise.
 */
async function createAudience(seeds: RecipientSeed[]) {
  return await createTestWorkspace(async fixture => {
    const workspaceId = fixture.workspace.id
    const domain = createTestDomain()
    const topic = await db.topic.create({
      data: { workspaceId, key: "newsletter", name: "Newsletter", kind: "marketing" },
    })

    const ids = new Map<string, string>()
    const names = new Map<string, string>()
    for (const [index, seed] of seeds.entries()) {
      const contact = await db.contact.create({
        data: {
          workspaceId,
          email: `${seed.name}@${domain}`,
          status: seed.status ?? "active",
          createdAt: new Date(START.getTime() + (seed.minute ?? index) * MINUTE_MS),
        },
      })
      ids.set(seed.name, contact.id)
      names.set(contact.id, seed.name)

      if (seed.newsletter !== undefined || seed.status !== "pending") {
        await db.subscription.create({
          data: {
            workspaceId,
            contactId: contact.id,
            topicId: topic.id,
            status: seed.newsletter ?? "subscribed",
            source: "api",
          },
        })
      }
    }

    function getId(name: string) {
      const id = ids.get(name)
      if (id === undefined) throw new Error(`No contact ${name}`)
      return id
    }

    async function createBroadcast(
      status: "approved" | "scheduled" = "approved",
      scheduledAt?: Date,
    ) {
      return await db.broadcast.create({
        data: {
          workspaceId,
          subject: "Issue 1",
          body: "Hello",
          topicId: topic.id,
          status,
          scheduledAt,
        },
      })
    }

    async function plan(
      options: {
        broadcastId?: string
        segmentContactIds?: string[]
        warmupCap?: number | null
      } = {},
    ) {
      return await planBroadcastRecipients({
        workspaceId,
        broadcastId: options.broadcastId ?? "bc_unsaved",
        topic: { id: topic.id, defaultSubscribed: false },
        segmentContactIds: options.segmentContactIds,
        warmupCap: options.warmupCap ?? null,
      })
    }

    return {
      workspaceId,
      domain,
      topic,
      getId,
      nameOf: (id: string) => names.get(id) ?? id,
      createBroadcast,
      plan,
      [Symbol.asyncDispose]: () => fixture[Symbol.asyncDispose](),
    }
  })
}

describe.skipIf(skipWithoutPostgres)("planBroadcastRecipients", () => {
  test("takes the topic's active subscribers, newest signups first, and counts who it leaves out", async () => {
    await using audience = await createAudience([
      { name: "oldest" },
      { name: "suppressed" },
      { name: "blocked" },
      { name: "pending", status: "pending", newsletter: "subscribed" },
      { name: "complained", status: "complained" },
      { name: "left", newsletter: "unsubscribed" },
      { name: "newest" },
    ])
    await db.suppression.create({
      data: {
        workspaceId: audience.workspaceId,
        email: `suppressed@${audience.domain}`,
        reason: "manual",
      },
    })
    await using _block = await createTestBlock("address", `blocked@${audience.domain}`)

    const plan = await audience.plan()

    expect(plan.recipients.map(recipient => audience.nameOf(recipient.contactId))).toEqual([
      "newest",
      "oldest",
    ])
    expect(plan.recipients[0]?.email).toBe(`newest@${audience.domain}`)
    // A contact that unsubscribed from the topic is not in the audience at all.
    expect(plan.audience).toBe(6)
    expect(plan.excluded).toEqual({ notActive: 2, notSubscribed: 0, suppressed: 1, blocked: 1 })
    expect(plan.capped).toBe(0)
  })

  test("keeps a segment's order, counts its contacts off the topic, and caps what is left", async () => {
    await using audience = await createAudience([
      { name: "a" },
      { name: "b", newsletter: "unsubscribed" },
      { name: "c" },
      { name: "d" },
      { name: "e" },
    ])
    const segment = ["d", "b", "a", "e", "c"].map(audience.getId)

    const plan = await audience.plan({ segmentContactIds: segment, warmupCap: 3 })

    expect(plan.recipients.map(recipient => audience.nameOf(recipient.contactId))).toEqual([
      "d",
      "a",
      "e",
    ])
    expect(plan.audience).toBe(5)
    expect(plan.excluded.notSubscribed).toBe(1)
    expect(plan.capped).toBe(1)
  })
})

describe.skipIf(skipWithoutPostgres)("planBroadcastRecipients for a later cohort", () => {
  test("leaves out contacts that hold a copy and fills the cap with the rest", async () => {
    await using audience = await createAudience([{ name: "a" }, { name: "b" }, { name: "c" }])
    const broadcast = await audience.createBroadcast()
    const first = await audience.plan({ broadcastId: broadcast.id, warmupCap: 1 })
    await freezeBroadcast({
      workspaceId: audience.workspaceId,
      id: broadcast.id,
      from: "news@news.example.com",
      replyTo: null,
      subject: "Issue 1",
      topicId: audience.topic.id,
      html: "<p>Hello</p>",
      text: "Hello",
      links: [],
      recipients: first.recipients,
    })

    const next = await audience.plan({ broadcastId: broadcast.id, warmupCap: 2 })

    expect(first.recipients.map(recipient => audience.nameOf(recipient.contactId))).toEqual(["c"])
    expect(next.recipients.map(recipient => audience.nameOf(recipient.contactId))).toEqual(["b"])
    expect(next).toMatchObject({ audience: 3, previous: 1, capped: 1 })
  })
})

describe.skipIf(skipWithoutPostgres)("freezeBroadcast", () => {
  test("moves a due broadcast to sending with one queued copy per recipient, once", async () => {
    await using audience = await createAudience([{ name: "a" }, { name: "b" }])
    const broadcast = await audience.createBroadcast()
    const { recipients } = await audience.plan()
    const options = {
      workspaceId: audience.workspaceId,
      id: broadcast.id,
      from: "News <news@news.example.com>",
      replyTo: null,
      subject: broadcast.subject,
      topicId: audience.topic.id,
      html: "<p>Hello</p>",
      text: "Hello",
      links: [],
      recipients,
    }

    expect(await freezeBroadcast(options)).toBe(true)
    expect(await freezeBroadcast(options)).toBe(false)

    // Even a broadcast moved back to `approved` by hand freezes no second copy for anyone.
    await db.broadcast.update({ where: { id: broadcast.id }, data: { status: "approved" } })
    expect(await freezeBroadcast(options)).toBe(true)

    const stored = await db.broadcast.findUniqueOrThrow({ where: { id: broadcast.id } })
    const messages = await db.message.findMany({ where: { broadcastId: broadcast.id } })
    expect(stored).toMatchObject({ status: "sending", recipientCount: 2, html: "<p>Hello</p>" })
    expect(messages).toHaveLength(2)
    expect(messages.map(message => message.dedupeKey).toSorted(compareKeys)).toEqual(
      ["a", "b"]
        .map(name => getBroadcastDedupeKey(broadcast.id, audience.getId(name)))
        .toSorted(compareKeys),
    )
    expect(messages.every(message => message.status === "queued" && message.html === null)).toBe(
      true,
    )
  })

  test("leaves a scheduled broadcast whose time has not come", async () => {
    await using audience = await createAudience([{ name: "a" }])
    const later = new Date(Date.now() + 60 * MINUTE_MS)
    const scheduled = await audience.createBroadcast("scheduled", later)
    const due = await audience.createBroadcast("scheduled", new Date(Date.now() - MINUTE_MS))

    const dueIds = (await listDueBroadcasts()).map(broadcast => broadcast.id)
    const frozen = await freezeBroadcast({
      workspaceId: audience.workspaceId,
      id: scheduled.id,
      from: "news@news.example.com",
      replyTo: null,
      subject: "Issue 1",
      topicId: audience.topic.id,
      html: "<p>Hello</p>",
      text: "Hello",
      links: [],
      recipients: [],
    })

    expect(dueIds).toContain(due.id)
    expect(dueIds).not.toContain(scheduled.id)
    expect(frozen).toBe(false)
  })
})

describe.skipIf(skipWithoutPostgres)("a broadcast's queue", () => {
  /** A sending broadcast with a queued copy for each contact. */
  async function createSendingQueue(names: string[]) {
    const audience = await createAudience(names.map(name => ({ name })))
    const broadcast = await audience.createBroadcast()
    await freezeBroadcast({
      workspaceId: audience.workspaceId,
      id: broadcast.id,
      from: "news@news.example.com",
      replyTo: null,
      subject: "Issue 1",
      topicId: audience.topic.id,
      html: "<p>Hello</p>",
      text: "Hello",
      links: [],
      recipients: (await audience.plan()).recipients,
    })
    const messages = await db.message.findMany({ where: { broadcastId: broadcast.id } })
    const byName = new Map(messages.map(message => [message.to.split("@")[0] ?? "", message.id]))

    return { audience, broadcast, messageOf: (name: string) => byName.get(name) ?? "" }
  }

  test("offers fresh copies and due retries, never a copy a run still waits on", async () => {
    const { audience, broadcast, messageOf } = await createSendingQueue([
      "fresh",
      "retrying",
      "waiting",
      "inflight",
    ])
    await using _audience = audience
    const now = new Date()
    const lastError = new Date(now.getTime() - 1.5 * MINUTE_MS)
    await db.message.update({
      where: { id: messageOf("retrying") },
      data: { attempts: 1, statusReason: "throttled", updatedAt: lastError },
    })
    await db.message.update({
      where: { id: messageOf("waiting") },
      data: { attempts: 2, statusReason: "throttled", updatedAt: lastError },
    })
    await db.message.update({ where: { id: messageOf("inflight") }, data: { attempts: 1 } })

    const due = await listDueBroadcastMessageIds(broadcast.id, 10, now)
    const retryAt = await findNextBroadcastRetryAt(broadcast.id)

    expect(due).toEqual([messageOf("fresh"), messageOf("retrying")])
    // The first retry waits a minute after its error, the second two minutes.
    expect(retryAt?.getTime()).toBe(lastError.getTime() + MINUTE_MS)
  })

  test("fails a copy a crashed run left claimed, as unconfirmed, and only once it is stale", async () => {
    const { audience, broadcast, messageOf } = await createSendingQueue(["stale", "recent"])
    await using _audience = audience
    await db.message.update({
      where: { id: messageOf("stale") },
      data: { attempts: 1, updatedAt: new Date(Date.now() - 10 * MINUTE_MS) },
    })
    await db.message.update({ where: { id: messageOf("recent") }, data: { attempts: 1 } })

    expect(await failStaleBroadcastAttempts(broadcast.id)).toBe(1)

    const stale = await db.message.findUniqueOrThrow({ where: { id: messageOf("stale") } })
    const recent = await db.message.findUniqueOrThrow({ where: { id: messageOf("recent") } })
    expect(stale).toMatchObject({ status: "failed", statusReason: UNCONFIRMED_SEND_REASON })
    expect(recent.status).toBe("queued")
  })

  test("hands a released copy back without spending its attempt", async () => {
    const { audience, broadcast, messageOf } = await createSendingQueue(["a"])
    await using _audience = audience
    await db.message.update({ where: { id: messageOf("a") }, data: { attempts: 1 } })

    await releaseBroadcastMessage(messageOf("a"), "SES paused sending")

    expect(await listDueBroadcastMessageIds(broadcast.id, 10)).toEqual([messageOf("a")])
  })

  test("marks the broadcast sent only once no copy is queued", async () => {
    const { audience, broadcast, messageOf } = await createSendingQueue(["a", "b"])
    await using _audience = audience
    await db.message.update({ where: { id: messageOf("a") }, data: { status: "sent" } })

    expect(await finishBroadcast(broadcast.id)).toBe(false)

    await db.message.update({ where: { id: messageOf("b") }, data: { status: "failed" } })
    expect(await finishBroadcast(broadcast.id)).toBe(true)
    expect(await finishBroadcast(broadcast.id)).toBe(false)

    const stored = await db.broadcast.findUniqueOrThrow({ where: { id: broadcast.id } })
    expect(stored.status).toBe("sent")
    expect(stored.sentAt).not.toBeNull()
  })
})
