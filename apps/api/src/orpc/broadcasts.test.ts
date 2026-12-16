import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { db, requireRow } from "@chute/database"
import {
  broadcasts,
  contacts,
  messages,
  segments,
  subscriptions,
  suppressions,
  topics,
  workspaces,
} from "@chute/database/schema"
import { skipWithoutPostgres } from "@chute/database/test-postgres"
import { createTestWorkspace } from "@chute/database/test-workspace"
import { and, eq } from "drizzle-orm"
import { startTestJobs, stopTestJobs } from "../lib/test-jobs"
import { createTestKey, requestJson, requestRpc, signUpTestPerson } from "../test-api"

interface BroadcastBody {
  id: string
  status: string
  subject: string
  body: string
  scheduledAt: string | null
  warmupCap: number | null
  segmentId: string | null
  topic: { key: string } | null
  approvedById: string | null
  updatedAt: string
  topicSubscribers?: number | null
  sendIssues?: string[]
}

interface MessageBody {
  to: string
  stream: string
  from: string
  status: string
  skipReason: string | null
  rejectReason: string | null
}

const DRAFT = {
  subject: "Issue 1",
  preheader: "Three new tools",
  body: "# Hello\n\n::button[Browse](https://example.com/list)",
  topic: "newsletter",
}

/**
 * A workspace ready to send broadcasts: a marketing sender and domain, a `newsletter` marketing
 * topic and a `comment-replies` notification topic, a `broadcasts:draft` key and a person.
 */
async function createClient() {
  return await createTestWorkspace(async fixture => {
    const { id, slug } = fixture.workspace
    await db
      .update(workspaces)
      .set({
        marketingFrom: "News <news@news.example.com>",
        marketingDomain: `${slug}.news.example.com`,
      })
      .where(eq(workspaces.id, id))
    await db.insert(topics).values([
      { workspaceId: id, key: "newsletter", name: "Newsletter", kind: "marketing" },
      { workspaceId: id, key: "comment-replies", name: "Replies", kind: "notification" },
    ])
    const { token } = await createTestKey(id, ["broadcasts:draft"])
    const person = await signUpTestPerson()
    const path = `/v1/workspaces/${slug}/broadcasts`

    async function send<T = BroadcastBody>(
      method: string,
      suffix: string,
      body?: unknown,
      sendToken = token,
    ) {
      return await requestJson<T>(`${path}${suffix}`, { method, token: sendToken, body })
    }

    /** A call on `/rpc` as the signed-in person. */
    async function sendAsPerson<T = BroadcastBody>(procedure: string, input: object) {
      const response = await requestRpc(`broadcasts/${procedure}`, person.cookie, {
        workspace: id,
        ...input,
      })
      const body = (await response.json()) as { json: T }
      return { status: response.status, body: body.json }
    }

    return {
      workspace: fixture.workspace,
      person,
      token,
      send,
      sendAsPerson,
      [Symbol.asyncDispose]: async () => {
        await person[Symbol.asyncDispose]()
        await fixture[Symbol.asyncDispose]()
      },
    }
  })
}

describe.skipIf(skipWithoutPostgres)("broadcasts", () => {
  beforeAll(async () => {
    await startTestJobs()
  })

  afterAll(async () => {
    await stopTestJobs()
  })

  test("drafts, changes, lists and reads a broadcast with a key", async () => {
    await using client = await createClient()

    const created = await client.send("POST", "", { ...DRAFT, warmupCap: 1000, segmentId: "seg_1" })
    const updated = await client.send("PATCH", `/${created.body.id}`, {
      subject: "Issue 1, again",
      segmentId: null,
    })
    const listed = await client.send<{ data: BroadcastBody[]; total: number }>(
      "GET",
      "?status=draft",
    )
    const read = await client.send("GET", `/${created.body.id}`)

    expect(created.status).toBe(201)
    expect(created.body).toMatchObject({
      id: expect.stringMatching(/^bc_/),
      status: "draft",
      topic: { key: "newsletter" },
      warmupCap: 1000,
      segmentId: "seg_1",
    })
    expect(updated.body).toMatchObject({
      subject: "Issue 1, again",
      segmentId: null,
      warmupCap: 1000,
    })
    expect(listed.body.total).toBe(1)
    expect(listed.body.data[0]).not.toHaveProperty("body")
    expect(read.body).toMatchObject({ topicSubscribers: 0, sendIssues: [] })
  })

  test("pages broadcasts matching any selected status in this workspace", async () => {
    await using client = await createClient()
    await using other = await createTestWorkspace()
    const draft = { workspaceId: client.workspace.id, subject: DRAFT.subject, body: DRAFT.body }
    await db
      .insert(broadcasts)
      .values([
        draft,
        { ...draft, status: "sent" },
        { ...draft, status: "cancelled" },
        { ...draft, workspaceId: other.workspace.id },
      ])

    const query = "?status[]=draft&status[]=sent&perPage=1"
    const first = await client.send<{ data: BroadcastBody[]; total: number }>("GET", query)
    const second = await client.send<{ data: BroadcastBody[] }>("GET", `${query}&page=2`)

    expect(first.body.total).toBe(2)
    expect(first.body.data).toHaveLength(1)
    expect(second.body.data).toHaveLength(1)
    expect([first.body.data[0]?.status, second.body.data[0]?.status]).toEqual(
      expect.arrayContaining(["draft", "sent"]),
    )
  })

  test("searches subjects and topic names within the selected statuses and workspace", async () => {
    await using client = await createClient()
    await using other = await createTestWorkspace()
    const workspaceId = client.workspace.id
    const topic = requireRow(
      await db
        .insert(topics)
        .values({ workspaceId, key: "offers", name: "Seasonal offers", kind: "marketing" })
        .returning(),
    )
    const draft = { workspaceId, subject: "Summer offer_10%", body: DRAFT.body }
    await db
      .insert(broadcasts)
      .values([
        draft,
        { ...draft, subject: "July sale", topicId: topic.id },
        { ...draft, subject: "OfferX100", status: "sent" },
        { ...draft, workspaceId: other.workspace.id },
      ])

    const matches = await client.send<{ data: BroadcastBody[]; total: number }>(
      "GET",
      "?query=%20OFFeR%20&status=draft",
    )
    expect(matches.body.total).toBe(2)
    expect(matches.body.data.map(row => row.subject)).toEqual(
      expect.arrayContaining([draft.subject, "July sale"]),
    )
    const literal = await client.send("GET", "?query=offer_10%25")
    expect(literal.body).toMatchObject({ total: 1, data: [{ subject: draft.subject }] })
  })

  test("refuses a notification topic, an unknown topic and a broken block", async () => {
    await using client = await createClient()

    const notification = await client.send("POST", "", { ...DRAFT, topic: "comment-replies" })
    const unknown = await client.send("POST", "", { ...DRAFT, topic: "missing" })
    const broken = await client.send("POST", "", {
      ...DRAFT,
      body: "::button[Go](http://example.com)",
    })

    expect(notification.status).toBe(400)
    expect(unknown.status).toBe(400)
    expect(broken.status).toBe(400)
    expect(JSON.stringify(broken.body)).toContain(
      "Line 1: Every URL in a block must start with https://.",
    )
  })

  test("counts the active contacts subscribed to the topic", async () => {
    await using client = await createClient()
    const { id: workspaceId } = client.workspace
    const topic = requireRow(
      await db
        .select()
        .from(topics)
        .where(and(eq(topics.workspaceId, workspaceId), eq(topics.key, "newsletter")))
        .limit(1),
    )
    for (const [email, status] of [
      ["a@example.com", "active"],
      ["b@example.com", "active"],
      ["c@example.com", "unsubscribed"],
    ] as const) {
      const contact = requireRow(
        await db.insert(contacts).values({ workspaceId, email, status }).returning(),
      )
      await db.insert(subscriptions).values({
        workspaceId,
        contactId: contact.id,
        topicId: topic.id,
        status: "subscribed",
        source: "api",
      })
    }

    const created = await client.send("POST", "", DRAFT)
    const read = await client.send("GET", `/${created.body.id}`)

    expect(read.body.topicSubscribers).toBe(2)
  })

  test("schedules only a broadcast that can send, and a change withdraws the request", async () => {
    await using client = await createClient()
    const withoutTopic = await client.send("POST", "", { ...DRAFT, topic: undefined })
    const refused = await client.send("POST", `/${withoutTopic.body.id}/schedule`, {})
    const read = await client.send("GET", `/${withoutTopic.body.id}`)

    const created = await client.send("POST", "", DRAFT)
    const past = await client.send("POST", `/${created.body.id}/schedule`, {
      scheduledAt: "2020-01-01T00:00:00Z",
    })
    const scheduled = await client.send("POST", `/${created.body.id}/schedule`, {
      scheduledAt: "2099-01-01T09:00:00Z",
    })
    const again = await client.send("POST", `/${created.body.id}/schedule`, {})
    const empty = await client.send("PATCH", `/${created.body.id}`, {})
    const changed = await client.send("PATCH", `/${created.body.id}`, { subject: "Fixed a typo" })

    expect(refused.status).toBe(400)
    expect(read.body.sendIssues).toEqual(["Pick the marketing topic whose subscribers get it."])
    expect(past.status).toBe(400)
    expect(scheduled.status).toBe(200)
    expect(scheduled.body).toMatchObject({
      status: "awaiting_approval",
      scheduledAt: "2099-01-01T09:00:00.000Z",
    })
    expect(again.status).toBe(409)
    expect(empty.body.status).toBe("awaiting_approval")
    expect(changed.body.status).toBe("draft")
  })

  test("refuses to schedule without the workspace's marketing sender and domain", async () => {
    await using client = await createClient()
    await db
      .update(workspaces)
      .set({ marketingFrom: null, marketingDomain: null })
      .where(eq(workspaces.id, client.workspace.id))
    const created = await client.send("POST", "", DRAFT)

    const refused = await client.send("POST", `/${created.body.id}/schedule`, {})

    expect(refused.status).toBe(400)
    expect(JSON.stringify(refused.body)).toContain("marketing sender")
    expect(JSON.stringify(refused.body)).toContain("marketing domain")
  })

  test("lets only a person approve, and only the version they read", async () => {
    await using client = await createClient()
    const { token } = await createTestKey(client.workspace.id, ["broadcasts:approve", "admin"])
    const created = await client.send("POST", "", DRAFT)
    const scheduled = await client.send("POST", `/${created.body.id}/schedule`, {
      scheduledAt: "2099-01-01T09:00:00Z",
    })

    const byKey = await client.send(
      "POST",
      `/${created.body.id}/approve`,
      {
        updatedAt: scheduled.body.updatedAt,
      },
      token,
    )
    const stale = await client.sendAsPerson("approve", {
      id: created.body.id,
      updatedAt: new Date(created.body.updatedAt),
    })
    const approved = await client.sendAsPerson("approve", {
      id: created.body.id,
      updatedAt: new Date(scheduled.body.updatedAt),
    })
    const changed = await client.send("PATCH", `/${created.body.id}`, { subject: "Too late" })

    expect(byKey.status).toBe(403)
    expect(stale.status).toBe(409)
    expect(approved.status).toBe(200)
    expect(approved.body).toMatchObject({
      status: "scheduled",
      approvedById: client.person.user.id,
    })
    expect(changed.status).toBe(409)
  })

  test("approves a broadcast without a time to send at once", async () => {
    await using client = await createClient()
    const created = await client.send("POST", "", DRAFT)
    const scheduled = await client.send("POST", `/${created.body.id}/schedule`, {})

    const approved = await client.sendAsPerson("approve", {
      id: created.body.id,
      updatedAt: new Date(scheduled.body.updatedAt),
    })

    expect(approved.body.status).toBe("approved")
  })

  test("refuses an approval after the send time passed", async () => {
    await using client = await createClient()
    const created = await client.send("POST", "", DRAFT)
    await client.send("POST", `/${created.body.id}/schedule`, {
      scheduledAt: "2099-01-01T09:00:00Z",
    })
    await db
      .update(broadcasts)
      .set({ scheduledAt: new Date("2020-01-01T09:00:00Z") })
      .where(eq(broadcasts.id, created.body.id))
    const read = await client.send("GET", `/${created.body.id}`)

    const late = await client.sendAsPerson("approve", {
      id: created.body.id,
      updatedAt: new Date(read.body.updatedAt),
    })

    expect(late.status).toBe(409)
    expect(JSON.stringify(late.body)).toContain("send time passed")
  })

  test("lets only a person cancel, and never a broadcast that is sending", async () => {
    await using client = await createClient()
    const created = await client.send("POST", "", DRAFT)
    const sending = await client.send("POST", "", DRAFT)
    await db.update(broadcasts).set({ status: "sending" }).where(eq(broadcasts.id, sending.body.id))

    const byKey = await client.send("POST", `/${created.body.id}/cancel`, {})
    const cancelled = await client.sendAsPerson("cancel", { id: created.body.id })
    const refused = await client.sendAsPerson("cancel", { id: sending.body.id })

    expect(byKey.status).toBe(403)
    expect(cancelled.body.status).toBe("cancelled")
    expect(refused.status).toBe(409)
  })

  test("previews a stored broadcast and unsaved content in the workspace's layout", async () => {
    await using client = await createClient()
    await db
      .update(workspaces)
      .set({ layoutKey: "openalternative" })
      .where(eq(workspaces.id, client.workspace.id))
    const created = await client.send("POST", "", DRAFT)

    const stored = await client.send<{ html: string; text: string }>(
      "GET",
      `/${created.body.id}/preview`,
    )
    const unsaved = await client.send<{ html: string; text: string }>("POST", "/preview", {
      subject: "Draft",
      body: "Unsaved **words**",
    })

    expect(stored.body.html).toContain("https://openalternative.co/logo.png")
    expect(stored.body.html).toContain('href="https://example.com/list"')
    expect(stored.body.text).toContain("Browse: https://example.com/list")
    expect(unsaved.body.html).toContain("<strong>words</strong>")
  })

  test("sends test copies on the marketing stream, past the suppression list and the checks", async () => {
    await using client = await createClient()
    const created = await client.send("POST", "", DRAFT)
    await db
      .insert(suppressions)
      .values({ workspaceId: client.workspace.id, email: "gone@example.com", reason: "complaint" })

    const sent = await client.send<{ data: MessageBody[] }>("POST", `/${created.body.id}/test`, {
      to: [
        "Reader@Example.com",
        "reader@example.com",
        "gone@example.com",
        "someone@nowhere.invalid",
      ],
    })

    expect(sent.status).toBe(200)
    expect(sent.body.data).toMatchObject([
      {
        to: "reader@example.com",
        stream: "marketing",
        from: "News <news@news.example.com>",
        status: "queued",
      },
      { to: "gone@example.com", status: "skipped", skipReason: "suppressed" },
      { status: "failed", rejectReason: "no_mail_host" },
    ])
  })

  test("skips a test copy to a contact who unsubscribed, bounced or complained", async () => {
    await using client = await createClient()
    const created = await client.send("POST", "", DRAFT)
    await db.insert(contacts).values([
      { workspaceId: client.workspace.id, email: "left@example.com", status: "unsubscribed" },
      { workspaceId: client.workspace.id, email: "fresh@example.com", status: "pending" },
    ])

    const sent = await client.send<{ data: MessageBody[] }>("POST", `/${created.body.id}/test`, {
      to: ["left@example.com", "fresh@example.com"],
    })

    expect(sent.status).toBe(200)
    expect(sent.body.data).toMatchObject([
      { to: "left@example.com", status: "skipped", skipReason: "unsubscribed" },
      { to: "fresh@example.com", status: "queued" },
    ])
  })

  test("stops test sends at 20 copies an hour per workspace", async () => {
    await using client = await createClient()
    const created = await client.send("POST", "", DRAFT)
    function getRecipients(round: number) {
      return Array.from({ length: 5 }, (_, index) => `reader${round}-${index}@example.com`)
    }

    const statuses = []
    for (const round of [1, 2, 3, 4, 5]) {
      const sent = await client.send("POST", `/${created.body.id}/test`, {
        to: getRecipients(round),
      })
      statuses.push(sent.status)
    }

    expect(statuses).toEqual([200, 200, 200, 200, 429])
  })

  test("holds the test limit when calls arrive at once", async () => {
    await using client = await createClient()
    const created = await client.send("POST", "", DRAFT)

    const statuses = await Promise.all(
      [1, 2, 3, 4, 5, 6].map(async round => {
        const to = Array.from({ length: 5 }, (_, index) => `burst${round}-${index}@example.com`)
        return (await client.send("POST", `/${created.body.id}/test`, { to })).status
      }),
    )

    expect(statuses.filter(status => status === 200)).toHaveLength(4)
    expect(await db.$count(messages, eq(messages.workspaceId, client.workspace.id))).toBe(20)
  })

  test("refuses a test send without a marketing sender", async () => {
    await using client = await createClient()
    await db
      .update(workspaces)
      .set({ marketingFrom: null })
      .where(eq(workspaces.id, client.workspace.id))
    const created = await client.send("POST", "", DRAFT)

    const refused = await client.send("POST", `/${created.body.id}/test`, { to: ["a@example.com"] })

    expect(refused.status).toBe(400)
  })

  test("dry-runs the whole send without writing anything or calling SES", async () => {
    await using client = await createClient()
    const workspaceId = client.workspace.id
    const topic = requireRow(
      await db
        .select()
        .from(topics)
        .where(and(eq(topics.workspaceId, workspaceId), eq(topics.key, "newsletter")))
        .limit(1),
    )
    const seeds = [
      { name: "a", status: "active" },
      { name: "b", status: "active" },
      { name: "suppressed", status: "active" },
      { name: "left", status: "unsubscribed" },
    ] as const
    for (const seed of seeds) {
      const contact = requireRow(
        await db
          .insert(contacts)
          .values({
            workspaceId,
            email: `${seed.name}@${client.workspace.slug}.example.com`,
            status: seed.status,
          })
          .returning(),
      )
      await db.insert(subscriptions).values({
        workspaceId,
        contactId: contact.id,
        topicId: topic.id,
        status: "subscribed",
        source: "api",
      })
    }
    await db.insert(suppressions).values({
      workspaceId,
      email: `suppressed@${client.workspace.slug}.example.com`,
      reason: "manual",
    })
    const created = await client.send("POST", "", { ...DRAFT, warmupCap: 1 })

    const dryRun = await client.send<{
      issues: string[]
      audience: number
      excluded: Record<string, number>
      capped: number
      recipients: number
      copies: number
      sendRate: number
      estimatedSeconds: number
    }>("GET", `/${created.body.id}/dry-run`)

    expect(dryRun.status).toBe(200)
    expect(dryRun.body).toMatchObject({
      issues: [],
      audience: 4,
      excluded: { notActive: 1, notSubscribed: 0, suppressed: 1, blocked: 0 },
      capped: 1,
      recipients: 1,
      copies: 1,
    })
    expect(dryRun.body.estimatedSeconds).toBe(Math.ceil(1 / dryRun.body.sendRate))
    expect(await db.$count(messages, eq(messages.workspaceId, workspaceId))).toBe(0)
    expect((await client.send("GET", `/${created.body.id}`)).body.status).toBe("draft")
  })

  test("names a segment that is gone in the send issues and the dry run", async () => {
    await using client = await createClient()
    const created = await client.send("POST", "", { ...DRAFT, segmentId: "seg_missing" })

    const read = await client.send("GET", `/${created.body.id}`)
    const dryRun = await client.send<{ issues: string[]; recipients: number }>(
      "GET",
      `/${created.body.id}/dry-run`,
    )
    const scheduled = await client.send("POST", `/${created.body.id}/schedule`, {})

    expect(read.body.sendIssues).toEqual(['The segment "seg_missing" does not exist.'])
    expect(dryRun.body).toMatchObject({
      issues: ['The segment "seg_missing" does not exist.'],
      recipients: 0,
    })
    expect(scheduled.status).toBe(400)
  })

  test("lets only a person pause and resume a sending broadcast", async () => {
    await using client = await createClient()
    const created = await client.send("POST", "", DRAFT)
    await db
      .update(broadcasts)
      .set({ status: "sending", startedAt: new Date(), recipientCount: 0 })
      .where(eq(broadcasts.id, created.body.id))

    const byKey = await client.send("POST", `/${created.body.id}/pause`, {})
    const paused = await client.sendAsPerson("pause", { id: created.body.id })
    const resumeByKey = await client.send("POST", `/${created.body.id}/resume`, {})
    const resumed = await client.sendAsPerson("resume", { id: created.body.id })
    const again = await client.sendAsPerson("resume", { id: created.body.id })

    expect(byKey.status).toBe(403)
    expect(paused.body).toMatchObject({ status: "paused", statusReason: "A person paused it." })
    expect(resumeByKey.status).toBe(403)
    expect(resumed.body).toMatchObject({ status: "sending", statusReason: null })
    expect(again.status).toBe(409)
  })

  test("resumes a broadcast that paused before it started as approved, to start it again", async () => {
    await using client = await createClient()
    const created = await client.send("POST", "", DRAFT)
    await db
      .update(broadcasts)
      .set({ status: "paused", statusReason: "It could not start." })
      .where(eq(broadcasts.id, created.body.id))

    const resumed = await client.sendAsPerson("resume", { id: created.body.id })

    expect(resumed.body).toMatchObject({ status: "approved", statusReason: null })
  })

  test("lets only a person extend a sent broadcast, to a cap above what it reached", async () => {
    await using client = await createClient()
    const created = await client.send("POST", "", { ...DRAFT, warmupCap: 1000 })
    await db
      .update(broadcasts)
      .set({ status: "sent", startedAt: new Date(), sentAt: new Date(), recipientCount: 1000 })
      .where(eq(broadcasts.id, created.body.id))

    const byKey = await client.send("POST", `/${created.body.id}/extend`, { warmupCap: 3000 })
    const tooSmall = await client.sendAsPerson("extend", { id: created.body.id, warmupCap: 1000 })
    const extended = await client.sendAsPerson("extend", { id: created.body.id, warmupCap: 3000 })
    const again = await client.sendAsPerson("extend", { id: created.body.id, warmupCap: 5000 })

    expect(byKey.status).toBe(403)
    expect(tooSmall.status).toBe(400)
    expect(extended.body).toMatchObject({
      status: "approved",
      warmupCap: 3000,
      approvedById: client.person.user.id,
    })
    expect(again.status).toBe(409)
  })

  test("refuses to extend a broadcast whose segment changed after its approval", async () => {
    await using client = await createClient()
    const segment = requireRow(
      await db
        .insert(segments)
        .values({
          workspaceId: client.workspace.id,
          name: "Readers",
          filter: { match: "all", conditions: [] },
          limit: 1000,
        })
        .returning(),
    )
    const created = await client.send("POST", "", {
      ...DRAFT,
      warmupCap: 1000,
      segmentId: segment.id,
    })
    const approvedAt = new Date(Date.now() - 60_000)
    await db
      .update(broadcasts)
      .set({
        status: "sent",
        approvedAt,
        startedAt: approvedAt,
        sentAt: approvedAt,
        recipientCount: 1000,
      })
      .where(eq(broadcasts.id, created.body.id))

    const changed = await client.sendAsPerson("extend", { id: created.body.id, warmupCap: 3000 })
    await db
      .update(segments)
      .set({ updatedAt: new Date(approvedAt.getTime() - 1000) })
      .where(eq(segments.id, segment.id))
    const unchanged = await client.sendAsPerson("extend", { id: created.body.id, warmupCap: 3000 })

    expect(changed.status).toBe(409)
    expect(unchanged.body).toMatchObject({ status: "approved", warmupCap: 3000 })
  })

  test("answers 403 to a key without the draft scope and 404 for another workspace's broadcast", async () => {
    await using client = await createClient()
    await using other = await createClient()
    const { token } = await createTestKey(client.workspace.id, ["send"])
    const foreign = await other.send("POST", "", DRAFT)

    const forbidden = await client.send("GET", "", undefined, token)
    const missing = await client.send("GET", `/${foreign.body.id}`)

    expect(forbidden.status).toBe(403)
    expect(missing.status).toBe(404)
  })
})
