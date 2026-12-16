import { describe, expect, test } from "bun:test"
import { db, requireRow } from "@chute/database"
import { getBroadcastResults } from "@chute/database/broadcast-results"
import { UNCONFIRMED_SEND_REASON } from "@chute/database/broadcast-sends"
import {
  cancelBroadcast,
  extendBroadcast,
  pauseBroadcast,
  resumeBroadcast,
} from "@chute/database/broadcasts"
import type { ContactStatus } from "@chute/database/enums"
import { recordSesEvent } from "@chute/database/events"
import { markMessageSent, startMessageAttempt } from "@chute/database/messages"
import {
  broadcasts,
  contacts as contactTable,
  events as eventTable,
  messages as messageTable,
  segments,
  subscriptions,
  suppressions,
  topics,
  users,
  workspaces,
} from "@chute/database/schema"
import { createTestBlock, createTestDomain } from "@chute/database/test-address-checks"
import { skipWithoutPostgres } from "@chute/database/test-postgres"
import { createTestWorkspace } from "@chute/database/test-workspace"
import { findWorkspaceTokenSecret } from "@chute/database/workspaces"
import type { EmailSendResult, EmailTransport } from "@underpin/email"
import { MINUTE_MS } from "@underpin/utils"
import { and, eq } from "drizzle-orm"
import { app } from "../app"
import type { AlertSender } from "../lib/alerts"
import { startBroadcast } from "../lib/broadcast-sending"
import { getClickUrl } from "../lib/click-links"
import { createFakeSesTransport, PERMANENT_FAILURE, TRANSIENT_FAILURE } from "../lib/fake-ses"
import { createClickToken } from "../lib/link-tokens"
import type { MarketingAccountState } from "../lib/send-rate"
import { createTestKey, requestApp } from "../test-api"
import { tamper } from "../test-tokens"
import { runBroadcastSend } from "./send-broadcast"

type Failure = Exclude<EmailSendResult, { status: "accepted" }>

interface ContactSeed {
  name: string
  status?: ContactStatus
  newsletter?: "subscribed" | "unsubscribed"
}

interface BroadcastSeed {
  segmentId?: string
  warmupCap?: number
}

/** SES's answer when it paused the account's sending. */
const PAUSED_FAILURE: Failure = {
  status: "rejected",
  error: {
    code: "ses-rejected",
    message: "Sending is paused for this account.",
    httpStatusCode: 400,
    providerCode: "SendingPausedException",
  },
}

/** An answer SES never confirmed, such as a call that timed out. */
const UNCONFIRMED_FAILURE: Failure = {
  status: "ambiguous",
  error: { code: "send-unconfirmed", message: "Amazon SES did not answer within 60 seconds." },
}

const ONE_CLICK = new URLSearchParams([["List-Unsubscribe", "One-Click"]]).toString()

const HEALTHY: MarketingAccountState = { sendRate: 14, isSendingEnabled: true }

/**
 * A workspace ready to send broadcasts, with a marketing `newsletter` topic and contacts named
 * by their local part on a domain of the test's own, each subscribed unless the seed says
 * otherwise, and helpers that freeze and send a broadcast through a fake SES.
 */
async function createSendFixture(seeds: ContactSeed[]) {
  return await createTestWorkspace(async fixture => {
    const { id: workspaceId, slug } = fixture.workspace
    const marketingDomain = `${slug}.news.example.com`
    const domain = createTestDomain()
    await db
      .update(workspaces)
      .set({
        marketingFrom: "Example News <news@news.example.com>",
        marketingReplyTo: "hello@example.com",
        marketingDomain,
        branding: { name: "Example News" },
      })
      .where(eq(workspaces.id, workspaceId))
    const topic = requireRow(
      await db
        .insert(topics)
        .values({ workspaceId, key: "newsletter", name: "Newsletter", kind: "marketing" })
        .returning(),
    )

    const contacts = new Map<string, string>()
    for (const [index, seed] of seeds.entries()) {
      const contact = requireRow(
        await db
          .insert(contactTable)
          .values({
            workspaceId,
            email: `${seed.name}@${domain}`,
            status: seed.status ?? "active",
            // Later seeds signed up later, so the default order sends them first.
            createdAt: new Date(Date.UTC(2026, 0, 1) + index * MINUTE_MS),
          })
          .returning(),
      )
      contacts.set(seed.name, contact.id)
      await db.insert(subscriptions).values({
        workspaceId,
        contactId: contact.id,
        topicId: topic.id,
        status: seed.newsletter ?? "subscribed",
        source: "api",
      })
    }

    const fake = createFakeSesTransport()
    const failures = new Map<string, Failure[]>()
    // Copies go out in no fixed order, so a refusal is set for a recipient by name.
    const transport: EmailTransport & { sent: typeof fake.sent } = {
      sent: fake.sent,
      send: async message => {
        const failure = failures.get(String(message.to).split("@")[0] ?? "")?.shift()
        return failure ?? (await fake.send(message))
      },
    }
    const paces: number[] = []
    const alerts: string[] = []
    const handovers: (Date | undefined)[] = []
    const senders: AlertSender[] = [{ name: "Test", send: async text => void alerts.push(text) }]

    async function createBroadcast({ segmentId, warmupCap }: BroadcastSeed = {}) {
      return requireRow(
        await db
          .insert(broadcasts)
          .values({
            workspaceId,
            subject: "Issue 1",
            preheader: "Three new tools",
            body: "# Hello\n\n::button[Browse](https://example.com/list)",
            topicId: topic.id,
            segmentId,
            warmupCap,
            status: "approved",
            approvedAt: new Date(),
          })
          .returning(),
      )
    }

    async function run(
      broadcastId: string,
      options: { account?: MarketingAccountState; runMs?: number } = {},
    ) {
      return await runBroadcastSend(
        { workspaceId, broadcastId },
        {
          transport,
          limiter: { wait: async perSecond => void paces.push(perSecond) },
          senders,
          getAccountState: async () => options.account ?? HEALTHY,
          runMs: options.runMs,
          enqueueNext: async (_input, startAfter) => void handovers.push(startAfter),
        },
      )
    }

    async function listMessages(broadcastId: string) {
      const messages = await db
        .select()
        .from(messageTable)
        .where(eq(messageTable.broadcastId, broadcastId))
      return new Map(messages.map(message => [message.to.split("@")[0] ?? "", message]))
    }

    async function getBroadcast(broadcastId: string) {
      return requireRow(
        await db.select().from(broadcasts).where(eq(broadcasts.id, broadcastId)).limit(1),
      )
    }

    function getContactId(name: string) {
      return contacts.get(name) ?? ""
    }

    /** The names the fake SES sent a copy to, sorted: copies go out in no fixed order. */
    function getSentNames() {
      return transport.sent
        .map(({ message }) => String(message.to).split("@")[0] ?? "")
        .toSorted((a, b) => a.localeCompare(b))
    }

    /** Answers the next copies to the named recipient with these refusals, one each. */
    function failFor(name: string, ...next: Failure[]) {
      failures.set(name, [...(failures.get(name) ?? []), ...next])
    }

    return {
      workspaceId,
      slug,
      marketingDomain,
      domain,
      topic,
      transport,
      failFor,
      failNext: fake.failNext,
      paces,
      alerts,
      handovers,
      createBroadcast,
      run,
      listMessages,
      getBroadcast,
      getContactId,
      getSentNames,
      [Symbol.asyncDispose]: () => fixture[Symbol.asyncDispose](),
    }
  })
}

/** A person who approves an extension, deleted at the end of the test. */
async function createTestPerson() {
  const user = requireRow(
    await db
      .insert(users)
      .values({ email: `person-${crypto.randomUUID()}@example.com`, name: "Test person" })
      .returning(),
  )

  return {
    id: user.id,
    [Symbol.asyncDispose]: async () => {
      await db.delete(users).where(eq(users.id, user.id))
    },
  }
}

/** A request to the app on a workspace's domain, as a mail client or a browser sends it. */
async function requestDomain(url: string, init: RequestInit = {}) {
  return await app.request(url, init)
}

describe.skipIf(skipWithoutPostgres)("startBroadcast", () => {
  test("freezes the topic's active subscribers and leaves out suppressed, blocked, unsubscribed and inactive contacts", async () => {
    await using fixture = await createSendFixture([
      { name: "kept" },
      { name: "suppressed" },
      { name: "blocked" },
      { name: "left", newsletter: "unsubscribed" },
      { name: "pending", status: "pending" },
      { name: "bounced", status: "bounced" },
    ])
    await db.insert(suppressions).values({
      workspaceId: fixture.workspaceId,
      email: `suppressed@${fixture.domain}`,
      reason: "manual",
    })
    await using _block = await createTestBlock("domain", `blocked.${fixture.domain}`)
    await using _address = await createTestBlock("address", `blocked@${fixture.domain}`)
    const broadcast = await fixture.createBroadcast()

    expect(await startBroadcast(fixture.workspaceId, broadcast.id)).toBe("started")

    const messages = await fixture.listMessages(broadcast.id)
    const stored = await fixture.getBroadcast(broadcast.id)
    expect([...messages.keys()]).toEqual(["kept"])
    expect(messages.get("kept")).toMatchObject({
      status: "queued",
      stream: "marketing",
      from: "Example News <news@news.example.com>",
      replyTo: "hello@example.com",
      subject: "Issue 1",
      topicId: fixture.topic.id,
      contactId: fixture.getContactId("kept"),
      dedupeKey: `broadcast:${broadcast.id}:${fixture.getContactId("kept")}`,
      html: null,
    })
    expect(stored).toMatchObject({ status: "sending", recipientCount: 1 })
    expect(stored.startedAt).not.toBeNull()
    expect(stored.html).toContain('href="{{unsubscribe_url}}"')
    expect(stored.html).toContain(`https://${fixture.marketingDomain}/view/`)
  })

  test("freezes a segment's contacts in its order and up to its limit, then the warm-up cap", async () => {
    await using fixture = await createSendFixture([
      { name: "a" },
      { name: "b" },
      { name: "c" },
      { name: "d" },
      { name: "e" },
    ])
    // The oldest signups first, three of them, then two after the cap.
    const segment = requireRow(
      await db
        .insert(segments)
        .values({
          workspaceId: fixture.workspaceId,
          name: "Oldest three",
          filter: { match: "all", conditions: [] },
          sortField: "signedUpAt",
          sortDirection: "asc",
          limit: 3,
        })
        .returning(),
    )
    const broadcast = await fixture.createBroadcast({ segmentId: segment.id, warmupCap: 2 })

    await startBroadcast(fixture.workspaceId, broadcast.id)
    expect(await fixture.run(broadcast.id)).toBe("sent")

    expect(fixture.getSentNames()).toEqual(["a", "b"])
    expect((await fixture.getBroadcast(broadcast.id)).recipientCount).toBe(2)
  })

  test("pauses a broadcast it cannot start, with the reason, instead of retrying every minute", async () => {
    await using fixture = await createSendFixture([{ name: "a" }])
    const broadcast = await fixture.createBroadcast({ segmentId: "seg_deleted" })

    expect(await startBroadcast(fixture.workspaceId, broadcast.id)).toBe("paused")

    const stored = await fixture.getBroadcast(broadcast.id)
    expect(stored.status).toBe("paused")
    expect(stored.statusReason).toContain('The segment "seg_deleted" does not exist.')
    expect((await fixture.listMessages(broadcast.id)).size).toBe(0)
  })

  test("starts once: a second start stores no second copy", async () => {
    await using fixture = await createSendFixture([{ name: "a" }, { name: "b" }])
    const broadcast = await fixture.createBroadcast()

    expect(await startBroadcast(fixture.workspaceId, broadcast.id)).toBe("started")
    expect(await startBroadcast(fixture.workspaceId, broadcast.id)).toBe("not_due")

    expect((await fixture.listMessages(broadcast.id)).size).toBe(2)
  })
})

describe.skipIf(skipWithoutPostgres)("runBroadcastSend", () => {
  test("sends each copy with its own unsubscribe link and one-click headers on the marketing domain", async () => {
    await using fixture = await createSendFixture([{ name: "a" }, { name: "b" }])
    const broadcast = await fixture.createBroadcast()
    await startBroadcast(fixture.workspaceId, broadcast.id)

    expect(await fixture.run(broadcast.id)).toBe("sent")

    const sent = fixture.transport.sent.map(({ message }) => message)
    const urls = sent.map(message => message.headers?.["List-Unsubscribe"]?.slice(1, -1) ?? "")
    expect(fixture.getSentNames()).toEqual(["a", "b"])
    expect(new Set(urls).size).toBe(2)
    for (const [index, message] of sent.entries()) {
      const url = urls[index] ?? ""
      expect(url.startsWith(`https://${fixture.marketingDomain}/unsubscribe/`)).toBe(true)
      expect(message.headers?.["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click")
      expect(message.html).toContain(`href="${url}"`)
      expect(message.html).not.toContain("{{unsubscribe_url}}")
      expect(message.text).toContain(`Unsubscribe: ${url}`)
      expect(message.html).toContain(`https://${fixture.marketingDomain}/view/`)
      expect(message.tags).toMatchObject({ workspace_id: fixture.workspaceId })
    }

    const messages = await fixture.listMessages(broadcast.id)
    const stored = await fixture.getBroadcast(broadcast.id)
    expect([...messages.values()].every(message => message.status === "sent")).toBe(true)
    expect(stored.status).toBe("sent")
    expect(stored.sentAt).not.toBeNull()
    expect(fixture.paces).toEqual([14, 14])
  })

  test("resumes after a crash without sending any copy twice", async () => {
    await using fixture = await createSendFixture([{ name: "a" }, { name: "b" }, { name: "c" }])
    const broadcast = await fixture.createBroadcast()
    await startBroadcast(fixture.workspaceId, broadcast.id)
    const before = await fixture.listMessages(broadcast.id)

    const claimed = before.get("b")
    const sent = before.get("c")
    if (!claimed || !sent) throw new Error("Missing broadcast copies")

    // A first run sent "c", then claimed "b" and stopped before SES answered.
    await db
      .update(messageTable)
      .set({ status: "sent", attempts: 1, sesMessageId: `ses-${crypto.randomUUID()}` })
      .where(eq(messageTable.id, sent.id))
    await startMessageAttempt(claimed.id)
    await db
      .update(messageTable)
      .set({ updatedAt: new Date(Date.now() - 10 * MINUTE_MS) })
      .where(eq(messageTable.id, claimed.id))

    expect(await fixture.run(broadcast.id)).toBe("sent")

    const after = await fixture.listMessages(broadcast.id)
    expect(fixture.getSentNames()).toEqual(["a"])
    expect(after.get("b")).toMatchObject({
      status: "failed",
      statusReason: UNCONFIRMED_SEND_REASON,
    })
    expect(after.get("c")?.status).toBe("sent")
  })

  test("retries a transient refusal after its delay and fails a permanent one with the reason", async () => {
    await using fixture = await createSendFixture([{ name: "a" }, { name: "b" }])
    const broadcast = await fixture.createBroadcast()
    await startBroadcast(fixture.workspaceId, broadcast.id)
    fixture.failFor("b", TRANSIENT_FAILURE)
    fixture.failFor("a", PERMANENT_FAILURE)

    expect(await fixture.run(broadcast.id)).toBe("continued")

    const first = await fixture.listMessages(broadcast.id)
    expect(first.get("b")).toMatchObject({ status: "queued", attempts: 1 })
    expect(first.get("b")?.statusReason).toContain("throttled")
    expect(first.get("a")).toMatchObject({ status: "failed" })
    expect(first.get("a")?.statusReason).toContain("MessageRejected")
    // The run hands over to one that starts when the retry is due, a minute after the error.
    const retryAt = fixture.handovers[0]?.getTime() ?? 0
    const retrying = first.get("b")
    if (!retrying) throw new Error("Missing copy for retry")
    const erroredAt = retrying.updatedAt.getTime()
    expect(retryAt - erroredAt).toBe(MINUTE_MS)

    await db
      .update(messageTable)
      .set({ updatedAt: new Date(Date.now() - 2 * MINUTE_MS) })
      .where(eq(messageTable.id, retrying.id))
    expect(await fixture.run(broadcast.id)).toBe("sent")

    const second = await fixture.listMessages(broadcast.id)
    expect(second.get("b")).toMatchObject({ status: "sent", attempts: 2, statusReason: null })
    expect(fixture.getSentNames()).toEqual(["b"])
  })

  test("fails a copy SES never confirmed rather than risk a second one", async () => {
    await using fixture = await createSendFixture([{ name: "a" }])
    const broadcast = await fixture.createBroadcast()
    await startBroadcast(fixture.workspaceId, broadcast.id)
    fixture.failFor("a", UNCONFIRMED_FAILURE)

    expect(await fixture.run(broadcast.id)).toBe("sent")

    const message = (await fixture.listMessages(broadcast.id)).get("a")
    expect(message?.status).toBe("failed")
    expect(message?.statusReason).toStartWith(UNCONFIRMED_SEND_REASON)
  })

  test("stops when SES pauses the account and keeps the queue intact until a person resumes", async () => {
    await using fixture = await createSendFixture([{ name: "a" }, { name: "b" }])
    const broadcast = await fixture.createBroadcast()
    await startBroadcast(fixture.workspaceId, broadcast.id)
    fixture.failNext(PAUSED_FAILURE)

    expect(await fixture.run(broadcast.id)).toBe("paused")

    const paused = await fixture.getBroadcast(broadcast.id)
    const queued = await fixture.listMessages(broadcast.id)
    expect(paused.status).toBe("paused")
    expect(paused.statusReason).toContain("SendingPausedException")
    expect([...queued.values()].map(message => [message.status, message.attempts])).toEqual([
      ["queued", 0],
      ["queued", 0],
    ])
    expect(fixture.alerts).toHaveLength(1)
    expect(fixture.alerts[0]).toContain('the broadcast "Issue 1" paused')
    // A run while it is paused sends nothing.
    expect(await fixture.run(broadcast.id)).toBe("idle")

    await resumeBroadcast({ workspaceId: fixture.workspaceId, id: broadcast.id })
    expect(await fixture.run(broadcast.id)).toBe("sent")
    expect(fixture.getSentNames()).toEqual(["a", "b"])
  })

  test("pauses without sending when the account's latest status says SES paused it", async () => {
    await using fixture = await createSendFixture([{ name: "a" }])
    const broadcast = await fixture.createBroadcast()
    await startBroadcast(fixture.workspaceId, broadcast.id)

    const result = await fixture.run(broadcast.id, {
      account: { sendRate: 14, isSendingEnabled: false },
    })

    expect(result).toBe("paused")
    expect(fixture.transport.sent).toHaveLength(0)
    expect((await fixture.listMessages(broadcast.id)).get("a")?.status).toBe("queued")
  })

  test("checks each copy again at send time, without spending the rate on a skipped one", async () => {
    await using fixture = await createSendFixture([
      { name: "kept" },
      { name: "suppressed" },
      { name: "left" },
      { name: "blocked" },
    ])
    const broadcast = await fixture.createBroadcast()
    await startBroadcast(fixture.workspaceId, broadcast.id)
    await db
      .insert(suppressions)
      .values({ workspaceId: null, email: `suppressed@${fixture.domain}`, reason: "bounce" })
    await db
      .update(subscriptions)
      .set({ status: "unsubscribed" })
      .where(eq(subscriptions.contactId, fixture.getContactId("left")))
    await using _block = await createTestBlock("address", `blocked@${fixture.domain}`)

    expect(await fixture.run(broadcast.id)).toBe("sent")

    const messages = await fixture.listMessages(broadcast.id)
    expect(fixture.getSentNames()).toEqual(["kept"])
    expect(messages.get("suppressed")).toMatchObject({
      status: "skipped",
      skipReason: "suppressed",
    })
    expect(messages.get("left")).toMatchObject({ status: "skipped", skipReason: "unsubscribed" })
    expect(messages.get("blocked")).toMatchObject({ status: "failed", rejectReason: "blocked" })
    expect(fixture.paces).toEqual([14])
    await db.delete(suppressions).where(eq(suppressions.email, `suppressed@${fixture.domain}`))
  })

  test("hands over to a successor when its time is up", async () => {
    await using fixture = await createSendFixture([{ name: "a" }])
    const broadcast = await fixture.createBroadcast()
    await startBroadcast(fixture.workspaceId, broadcast.id)

    expect(await fixture.run(broadcast.id, { runMs: 0 })).toBe("continued")

    expect(fixture.handovers).toEqual([undefined])
    expect(fixture.transport.sent).toHaveLength(0)
  })

  test("sends nothing for a paused broadcast, and cancelling fails its queued copies", async () => {
    await using fixture = await createSendFixture([{ name: "a" }])
    const broadcast = await fixture.createBroadcast()
    const key = { workspaceId: fixture.workspaceId, id: broadcast.id }
    await startBroadcast(fixture.workspaceId, broadcast.id)

    await pauseBroadcast(key, "A person paused it.")
    expect(await fixture.run(broadcast.id)).toBe("idle")

    await cancelBroadcast(key)
    const message = (await fixture.listMessages(broadcast.id)).get("a")
    expect(fixture.transport.sent).toHaveLength(0)
    expect(message).toMatchObject({ status: "failed" })
    expect(message?.statusReason).toContain("cancelled")
  })
})

describe.skipIf(skipWithoutPostgres)("a broadcast's safety under faults", () => {
  test("two runs at once send each copy once", async () => {
    const names = Array.from({ length: 12 }, (_, index) => ({ name: `r${index}` }))
    await using fixture = await createSendFixture(names)
    const broadcast = await fixture.createBroadcast()
    await startBroadcast(fixture.workspaceId, broadcast.id)

    await Promise.all([fixture.run(broadcast.id), fixture.run(broadcast.id)])

    expect(fixture.getSentNames()).toHaveLength(12)
    expect(new Set(fixture.getSentNames()).size).toBe(12)
    const messages = [...(await fixture.listMessages(broadcast.id)).values()]
    expect(messages.every(message => message.status === "sent" && message.attempts === 1)).toBe(
      true,
    )
  })

  test("fails a copy whose transport threw as unconfirmed, with a generic reason", async () => {
    await using fixture = await createSendFixture([{ name: "a" }])
    const broadcast = await fixture.createBroadcast()
    await startBroadcast(fixture.workspaceId, broadcast.id)

    const result = await runBroadcastSend(
      { workspaceId: fixture.workspaceId, broadcastId: broadcast.id },
      {
        transport: {
          send: () => Promise.reject(new Error("socket closed: postgres://secret@host")),
        },
        limiter: { wait: async () => {} },
        senders: [],
        getAccountState: async () => HEALTHY,
        enqueueNext: async () => {},
      },
    )

    const message = (await fixture.listMessages(broadcast.id)).get("a")
    expect(result).toBe("sent")
    expect(message?.status).toBe("failed")
    expect(message?.statusReason).toStartWith(UNCONFIRMED_SEND_REASON)
    expect(message?.statusReason).not.toContain("secret")
  })

  test("pauses with the copies queued when the marketing domain is gone or the stream is off", async () => {
    await using fixture = await createSendFixture([{ name: "a" }, { name: "b" }])
    const broadcast = await fixture.createBroadcast()
    await startBroadcast(fixture.workspaceId, broadcast.id)
    await db
      .update(workspaces)
      .set({ marketingDomain: null })
      .where(eq(workspaces.id, fixture.workspaceId))

    expect(await fixture.run(broadcast.id)).toBe("paused")
    const afterDomain = await fixture.getBroadcast(broadcast.id)
    expect(afterDomain.statusReason).toContain("marketing domain")

    await db
      .update(workspaces)
      .set({ marketingDomain: fixture.marketingDomain })
      .where(eq(workspaces.id, fixture.workspaceId))
    await resumeBroadcast({ workspaceId: fixture.workspaceId, id: broadcast.id })
    const offRun = await runBroadcastSend(
      { workspaceId: fixture.workspaceId, broadcastId: broadcast.id },
      {
        transport: null,
        limiter: { wait: async () => {} },
        senders: [],
        getAccountState: async () => HEALTHY,
        enqueueNext: async () => {},
      },
    )

    const messages = [...(await fixture.listMessages(broadcast.id)).values()]
    expect(offRun).toBe("paused")
    expect((await fixture.getBroadcast(broadcast.id)).statusReason).toContain("stream is off")
    expect(messages.map(message => [message.status, message.attempts])).toEqual([
      ["queued", 0],
      ["queued", 0],
    ])
    expect(fixture.transport.sent).toHaveLength(0)
  })

  test("records a copy SES took while its broadcast was cancelled as sent", async () => {
    await using fixture = await createSendFixture([{ name: "a" }])
    const broadcast = await fixture.createBroadcast()
    const key = { workspaceId: fixture.workspaceId, id: broadcast.id }
    await startBroadcast(fixture.workspaceId, broadcast.id)
    const copy = (await fixture.listMessages(broadcast.id)).get("a")

    // A run claimed the copy and waits for SES while a person pauses, then cancels.
    await startMessageAttempt(copy?.id ?? "")
    await pauseBroadcast(key, "A person paused it.")
    await cancelBroadcast(key)
    await markMessageSent(copy?.id ?? "", `ses-${crypto.randomUUID()}`)

    const stored = (await fixture.listMessages(broadcast.id)).get("a")
    expect(stored).toMatchObject({ status: "sent", statusReason: null })
  })
})

describe.skipIf(skipWithoutPostgres)("a warm-up across cohorts", () => {
  test("extends a sent broadcast to its next cohort without a second copy for anyone", async () => {
    await using fixture = await createSendFixture([{ name: "a" }, { name: "b" }, { name: "c" }])
    await using person = await createTestPerson()
    const broadcast = await fixture.createBroadcast({ warmupCap: 1 })
    const key = { workspaceId: fixture.workspaceId, id: broadcast.id }
    await startBroadcast(fixture.workspaceId, broadcast.id)
    expect(await fixture.run(broadcast.id)).toBe("sent")
    // The newest signup goes first.
    expect(fixture.getSentNames()).toEqual(["c"])

    await extendBroadcast({ ...key, userId: person.id, warmupCap: 3 })
    expect(await startBroadcast(fixture.workspaceId, broadcast.id)).toBe("started")
    expect(await fixture.run(broadcast.id)).toBe("sent")

    const stored = await fixture.getBroadcast(broadcast.id)
    expect(fixture.getSentNames()).toEqual(["a", "b", "c"])
    expect(stored).toMatchObject({ status: "sent", recipientCount: 3, warmupCap: 3 })
    expect((await fixture.listMessages(broadcast.id)).size).toBe(3)
  })
})

describe.skipIf(skipWithoutPostgres)("a broadcast copy's links", () => {
  /** A sent broadcast to one reader, with the URLs its copy carried. */
  async function sendOne() {
    const fixture = await createSendFixture([{ name: "reader" }])
    const broadcast = await fixture.createBroadcast()
    await startBroadcast(fixture.workspaceId, broadcast.id)
    await fixture.run(broadcast.id)

    const [sent] = fixture.transport.sent
    const unsubscribeUrl = sent?.message.headers?.["List-Unsubscribe"]?.slice(1, -1) ?? ""
    const webVersionUrl = /href="(https:\/\/[^"]+\/view\/[^"]+)"/.exec(
      sent?.message.html ?? "",
    )?.[1]

    return { fixture, broadcast, unsubscribeUrl, webVersionUrl: webVersionUrl ?? "" }
  }

  test("one-click POST unsubscribes from the broadcast's topic, and the link opens the preferences page", async () => {
    const { fixture, unsubscribeUrl } = await sendOne()
    await using _fixture = fixture

    const page = await requestDomain(unsubscribeUrl)
    const oneClick = await requestDomain(unsubscribeUrl, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: ONE_CLICK,
    })

    const subscription = requireRow(
      await db
        .select()
        .from(subscriptions)
        .where(
          and(
            eq(subscriptions.contactId, fixture.getContactId("reader")),
            eq(subscriptions.topicId, fixture.topic.id),
          ),
        )
        .limit(1),
    )
    expect(page.status).toBe(200)
    expect(await page.text()).toContain(`/preferences/`)
    expect(oneClick.status).toBe(200)
    expect(subscription).toMatchObject({ status: "unsubscribed", source: "one_click" })
  })

  test("the web version shows the copy on the marketing domain without anyone's unsubscribe link", async () => {
    const { fixture, webVersionUrl } = await sendOne()
    await using _fixture = fixture

    const page = await requestDomain(webVersionUrl)
    const html = await page.text()
    const tampered = await requestDomain(tamper(webVersionUrl))

    expect(webVersionUrl.startsWith(`https://${fixture.marketingDomain}/view/`)).toBe(true)
    expect(page.status).toBe(200)
    expect(page.headers.get("cache-control")).toBe("no-store")
    expect(html).toContain("Hello")
    expect(html).toContain("https://example.com/list")
    expect(html).not.toContain("/unsubscribe/")
    expect(tampered.status).toBe(404)
  })

  test("the web version of a broadcast that has not started answers 404", async () => {
    const { fixture, webVersionUrl } = await sendOne()
    await using _fixture = fixture
    await db
      .update(broadcasts)
      .set({ startedAt: null })
      .where(eq(broadcasts.workspaceId, fixture.workspaceId))

    expect((await requestDomain(webVersionUrl)).status).toBe(404)
  })
})

describe.skipIf(skipWithoutPostgres)("a broadcast copy's tracked links", () => {
  /** A sent broadcast to one reader, with the click redirect its copy carried. */
  async function sendTracked() {
    const fixture = await createSendFixture([{ name: "reader" }])
    const broadcast = await fixture.createBroadcast()
    await startBroadcast(fixture.workspaceId, broadcast.id)
    await fixture.run(broadcast.id)

    const message = fixture.transport.sent[0]?.message
    const clickUrl = /href="(https:\/\/[^"]+\/click\/[^"]+)"/.exec(message?.html ?? "")?.[1] ?? ""

    return { fixture, broadcast, message, clickUrl }
  }

  test("links each content link through the click redirect and leaves the footer's links as they are", async () => {
    const { fixture, broadcast, message, clickUrl } = await sendTracked()
    await using _fixture = fixture
    const stored = await fixture.getBroadcast(broadcast.id)

    expect(stored.links).toEqual(["https://example.com/list"])
    expect(clickUrl.startsWith(`https://${fixture.marketingDomain}/click/`)).toBe(true)
    expect(message?.html).not.toContain('href="https://example.com/list"')
    expect(message?.html).not.toContain("{{click:")
    expect(message?.text).toContain(`Browse: ${clickUrl}`)
    expect(message?.html).toContain(`https://${fixture.marketingDomain}/unsubscribe/`)
    expect(message?.html).toContain(`https://${fixture.marketingDomain}/view/`)
  })

  test("records the click, moves the contact's last click and forwards to the link", async () => {
    const { fixture, clickUrl } = await sendTracked()
    await using _fixture = fixture

    const response = await requestDomain(clickUrl)
    await requestDomain(clickUrl)

    const contactId = fixture.getContactId("reader")
    const events = await db
      .select()
      .from(eventTable)
      .where(and(eq(eventTable.contactId, contactId), eq(eventTable.type, "click")))
    const contact = requireRow(
      await db.select().from(contactTable).where(eq(contactTable.id, contactId)).limit(1),
    )
    expect(response.status).toBe(302)
    expect(response.headers.get("location")).toBe("https://example.com/list")
    expect(events).toHaveLength(2)
    expect(events[0]?.payload).toEqual({ url: "https://example.com/list", linkIndex: 0 })
    expect(contact.lastClickedAt).not.toBeNull()
  })

  test("answers 404 and records nothing for a tampered token, an unknown link or another workspace's copy", async () => {
    const { fixture, broadcast, clickUrl } = await sendTracked()
    await using _fixture = fixture
    await using other = await createSendFixture([])
    const secret = (await findWorkspaceTokenSecret(fixture.workspaceId)) ?? ""
    const [message] = await fixture.listMessages(broadcast.id).then(map => [...map.values()])
    const unknownLink = createClickToken(secret, { messageId: message?.id ?? "", linkIndex: 1 })

    const tampered = await requestDomain(tamper(clickUrl))
    const unknown = await requestDomain(getClickUrl(fixture.marketingDomain, unknownLink))
    const elsewhere = await requestDomain(
      clickUrl.replace(fixture.marketingDomain, other.marketingDomain),
    )

    expect(tampered.status).toBe(404)
    expect(unknown.status).toBe(404)
    expect(elsewhere.status).toBe(404)
    expect(
      await db.$count(
        eventTable,
        and(eq(eventTable.workspaceId, fixture.workspaceId), eq(eventTable.type, "click")),
      ),
    ).toBe(0)
  })

  test("a HEAD request forwards without recording a click", async () => {
    const { fixture, clickUrl } = await sendTracked()
    await using _fixture = fixture

    const response = await requestDomain(clickUrl, { method: "HEAD" })

    expect(response.status).toBe(302)
    expect(
      await db.$count(
        eventTable,
        and(eq(eventTable.workspaceId, fixture.workspaceId), eq(eventTable.type, "click")),
      ),
    ).toBe(0)
  })
})

/** Stores an SES event for a broadcast's copy, as the event consumer does. */
async function recordCopyEvent(
  message: { sesMessageId: string | null; to: string; from: string; subject: string },
  type: "delivery" | "bounce" | "complaint",
  bounceType?: "permanent" | "transient",
) {
  await recordSesEvent({
    externalId: crypto.randomUUID(),
    type,
    bounceType,
    mail: {
      sesMessageId: message.sesMessageId ?? "",
      from: message.from,
      to: message.to,
      subject: message.subject,
      sentAt: new Date(),
    },
    recipients: [message.to],
    occurredAt: new Date(),
    payload: {},
    stream: "marketing",
  })
}

describe.skipIf(skipWithoutPostgres)("a broadcast's results", () => {
  test("counts each outcome once per recipient, through the API too", async () => {
    await using fixture = await createSendFixture([
      { name: "clicker" },
      { name: "complainer" },
      { name: "leaver" },
      { name: "bouncer" },
      { name: "refused" },
      { name: "soft" },
    ])
    const broadcast = await fixture.createBroadcast()
    await startBroadcast(fixture.workspaceId, broadcast.id)
    fixture.failFor("refused", PERMANENT_FAILURE)
    await fixture.run(broadcast.id)

    const messages = await fixture.listMessages(broadcast.id)
    for (const name of ["clicker", "complainer", "leaver", "soft"]) {
      const message = messages.get(name)
      if (message) await recordCopyEvent(message, "delivery")
    }
    const complainer = messages.get("complainer")
    const bouncer = messages.get("bouncer")
    const soft = messages.get("soft")
    if (complainer) await recordCopyEvent(complainer, "complaint")
    if (bouncer) await recordCopyEvent(bouncer, "bounce", "permanent")
    if (soft) await recordCopyEvent(soft, "bounce", "transient")

    const clicker = fixture.transport.sent.find(({ message }) =>
      String(message.to).startsWith("clicker@"),
    )
    const clickUrl = /href="(https:\/\/[^"]+\/click\/[^"]+)"/.exec(clicker?.message.html ?? "")?.[1]
    await requestDomain(clickUrl ?? "")
    await requestDomain(clickUrl ?? "")

    const leaver = fixture.transport.sent.find(({ message }) =>
      String(message.to).startsWith("leaver@"),
    )
    await requestDomain(leaver?.message.headers?.["List-Unsubscribe"]?.slice(1, -1) ?? "", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: ONE_CLICK,
    })

    const expected = {
      recipients: 6,
      sent: 5,
      delivered: 4,
      bounced: 1,
      // A complaint unsubscribes too, but by the complaint, so it counts only as a complaint.
      complained: 1,
      clicked: 1,
      unsubscribed: 1,
      failed: 1,
      queued: 0,
    }
    expect(await getBroadcastResults(broadcast.id)).toEqual(expected)

    const { slug } = fixture
    const { token } = await createTestKey(fixture.workspaceId, ["broadcasts:draft"])
    const response = await requestApp(`/v1/workspaces/${slug}/broadcasts/${broadcast.id}/results`, {
      token,
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual(expected)
  })

  test("leaves an unsubscribe to the later copy for the topic that came before it", async () => {
    await using fixture = await createSendFixture([{ name: "reader" }])
    const first = await fixture.createBroadcast()
    await startBroadcast(fixture.workspaceId, first.id)
    await fixture.run(first.id)
    const second = await fixture.createBroadcast()
    await startBroadcast(fixture.workspaceId, second.id)
    await fixture.run(second.id)

    const latest = fixture.transport.sent.at(-1)?.message
    await requestDomain(latest?.headers?.["List-Unsubscribe"]?.slice(1, -1) ?? "", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: ONE_CLICK,
    })

    expect((await getBroadcastResults(first.id)).unsubscribed).toBe(0)
    expect((await getBroadcastResults(second.id)).unsubscribed).toBe(1)
  })
})

interface SeedCounts {
  sent: number
  delivered: number
  bounced?: number
  complained?: number
}

/**
 * Stores copies of a sending broadcast as already sent, with their SES events, so a test reaches
 * the safety stop's minimum without sending hundreds of copies. The first `delivered` copies have
 * a delivery, the next `bounced` a hard bounce, and the first `complained` a complaint.
 */
async function seedSentCopies(
  fixture: Awaited<ReturnType<typeof createSendFixture>>,
  broadcastId: string,
  { sent, delivered, bounced = 0, complained = 0 }: SeedCounts,
) {
  const sentAt = new Date()
  const ids = Array.from({ length: sent }, () => crypto.randomUUID())
  await db.insert(messageTable).values(
    ids.map(id => ({
      id,
      workspaceId: fixture.workspaceId,
      stream: "marketing" as const,
      to: `seed-${id}@${fixture.domain}`,
      from: "news@news.example.com",
      subject: "Issue 1",
      status: "sent" as const,
      sesMessageId: `ses-${id}`,
      attempts: 1,
      sentAt,
      topicId: fixture.topic.id,
      broadcastId,
    })),
  )

  const events = [
    ...ids.slice(0, delivered).map(id => ({ id, type: "delivery" as const })),
    ...ids.slice(delivered, delivered + bounced).map(id => ({ id, type: "bounce" as const })),
    ...ids.slice(0, complained).map(id => ({ id, type: "complaint" as const })),
  ]
  await db.insert(eventTable).values(
    events.map(({ id, type }) => ({
      workspaceId: fixture.workspaceId,
      messageId: id,
      type,
      bounceType: type === "bounce" ? ("permanent" as const) : undefined,
      stream: "marketing" as const,
      externalId: `seed-${type}-${id}`,
      payload: {},
      occurredAt: sentAt,
    })),
  )
}

describe.skipIf(skipWithoutPostgres)("the safety stop", () => {
  /** A broadcast sending to one reader whose copy is still queued, beside the seeded copies. */
  async function startSending(counts: SeedCounts) {
    const fixture = await createSendFixture([{ name: "reader" }])
    const broadcast = await fixture.createBroadcast()
    await startBroadcast(fixture.workspaceId, broadcast.id)
    await seedSentCopies(fixture, broadcast.id, counts)

    return { fixture, broadcast }
  }

  test("pauses a broadcast whose hard bounce rate passed 2%, alerts and keeps its copies queued", async () => {
    const { fixture, broadcast } = await startSending({ sent: 1000, delivered: 979, bounced: 21 })
    await using _fixture = fixture

    expect(await fixture.run(broadcast.id)).toBe("paused")

    const stored = await fixture.getBroadcast(broadcast.id)
    expect(stored.status).toBe("paused")
    expect(stored.statusReason).toBe(
      "Its hard bounce rate reached 2.1% (21 of 1,000 sent), past the safety stop at 2%.",
    )
    expect(fixture.transport.sent).toHaveLength(0)
    expect((await fixture.listMessages(broadcast.id)).get("reader")?.status).toBe("queued")
    expect(fixture.alerts).toHaveLength(1)
    expect(fixture.alerts[0]).toContain("hard bounce rate reached 2.1%")
  })

  test("pauses a broadcast whose complaint rate passed 0.05%", async () => {
    const { fixture, broadcast } = await startSending({
      sent: 2000,
      delivered: 2000,
      complained: 2,
    })
    await using _fixture = fixture

    expect(await fixture.run(broadcast.id)).toBe("paused")
    expect((await fixture.getBroadcast(broadcast.id)).statusReason).toContain(
      "complaint rate reached 0.1%",
    )
  })

  test("goes on with rates exactly at their lines", async () => {
    const { fixture, broadcast } = await startSending({
      sent: 2000,
      delivered: 1960,
      bounced: 40,
      complained: 1,
    })
    await using _fixture = fixture

    expect(await fixture.run(broadcast.id)).toBe("sent")
    expect(fixture.alerts).toHaveLength(0)
  })

  test("waits for 500 deliveries, whatever the rates", async () => {
    const { fixture, broadcast } = await startSending({
      sent: 600,
      delivered: 499,
      bounced: 101,
      complained: 50,
    })
    await using _fixture = fixture

    expect(await fixture.run(broadcast.id)).toBe("sent")
    expect(fixture.getSentNames()).toEqual(["reader"])
  })

  test("goes on after a person resumes it, counting only copies sent since", async () => {
    const { fixture, broadcast } = await startSending({ sent: 1000, delivered: 979, bounced: 21 })
    await using _fixture = fixture
    await fixture.run(broadcast.id)

    await resumeBroadcast({ workspaceId: fixture.workspaceId, id: broadcast.id })

    expect(await fixture.run(broadcast.id)).toBe("sent")
    expect(fixture.getSentNames()).toEqual(["reader"])
    expect((await fixture.getBroadcast(broadcast.id)).safetyStopFrom).not.toBeNull()
  })

  test("keeps counting after a person resumes a pause the stop did not cause", async () => {
    const { fixture, broadcast } = await startSending({ sent: 450, delivered: 432, bounced: 18 })
    await using _fixture = fixture
    await pauseBroadcast(
      { workspaceId: fixture.workspaceId, id: broadcast.id },
      "A person paused it.",
    )

    await resumeBroadcast({ workspaceId: fixture.workspaceId, id: broadcast.id })
    await seedSentCopies(fixture, broadcast.id, { sent: 100, delivered: 98, bounced: 2 })

    expect((await fixture.getBroadcast(broadcast.id)).safetyStopFrom).toBeNull()
    expect(await fixture.run(broadcast.id)).toBe("paused")
    expect((await fixture.getBroadcast(broadcast.id)).statusReason).toContain(
      "hard bounce rate reached 3.64% (20 of 550 sent)",
    )
  })

  test("extends to a later cohort with the link numbers the first cohort's copies carry", async () => {
    await using fixture = await createSendFixture([{ name: "first" }, { name: "second" }])
    await using person = await createTestPerson()
    const broadcast = await fixture.createBroadcast({ warmupCap: 1 })
    await startBroadcast(fixture.workspaceId, broadcast.id)
    await fixture.run(broadcast.id)
    await db
      .update(broadcasts)
      .set({ links: ["https://example.com/earlier", "https://example.com/list"] })
      .where(eq(broadcasts.id, broadcast.id))

    await extendBroadcast({
      workspaceId: fixture.workspaceId,
      id: broadcast.id,
      userId: person.id,
      warmupCap: 2,
    })
    await startBroadcast(fixture.workspaceId, broadcast.id)

    const stored = await fixture.getBroadcast(broadcast.id)
    expect(stored.links).toEqual(["https://example.com/earlier", "https://example.com/list"])
    expect(stored.html).toContain("{{click:1}}")
    expect(stored.html).not.toContain("{{click:0}}")
  })
})
