import { describe, expect, test } from "bun:test"
import { db, requireRow } from "@chute/database"
import { createContactProperty, deleteContactProperty } from "@chute/database/contact-properties"
import { broadcasts, contacts, segments, subscriptions } from "@chute/database/schema"
import { skipWithoutPostgres } from "@chute/database/test-postgres"
import { createTestWorkspace } from "@chute/database/test-workspace"
import { createTopic } from "@chute/database/topics"
import { eq } from "drizzle-orm"
import { createTestKey, requestJson } from "../test-api"

interface SegmentBody {
  id: string
  name: string
  filter: unknown
  sort: unknown
  limit: number | null
}

interface ErrorBody {
  message: string
  data?: { issues: { path: number[]; message: string }[] }
}

const VERIFIED_READERS = {
  match: "all",
  conditions: [
    { field: "property", property: "verification", operator: "eq", value: "ok" },
    { field: "status", operator: "in", values: ["active"] },
    { field: "topic", topic: "newsletter", operator: "subscribed" },
  ],
}

/**
 * A workspace with a `verification` property, an opt-in newsletter, three verified readers, one
 * unverified reader, and a `contacts` key with a send helper on its `/v1` paths.
 */
async function createClient() {
  return await createTestWorkspace(async fixture => {
    const workspaceId = fixture.workspace.id
    const { token } = await createTestKey(workspaceId, ["contacts"])
    const path = `/v1/workspaces/${fixture.workspace.slug}`

    const property = await createContactProperty({
      workspaceId,
      name: "verification",
      type: "enum",
      label: "Verification",
      options: ["ok", "unknown"],
    })
    const newsletter = await createTopic({
      workspaceId,
      key: "newsletter",
      name: "Newsletter",
      kind: "marketing",
      defaultSubscribed: false,
    })

    for (const [name, verification] of [
      ["ann", "ok"],
      ["ben", "ok"],
      ["cat", "ok"],
      ["dan", "unknown"],
    ] as const) {
      const contact = requireRow(
        await db
          .insert(contacts)
          .values({ workspaceId, email: `${name}@example.com`, properties: { verification } })
          .returning(),
      )
      await db.insert(subscriptions).values({
        workspaceId,
        contactId: contact.id,
        topicId: newsletter.id,
        status: "subscribed",
        source: "api",
      })
    }

    async function send<T>(method: string, suffix: string, body?: unknown, sendToken = token) {
      return await requestJson<T>(`${path}${suffix}`, { method, token: sendToken, body })
    }

    return { ...fixture, workspaceId, token, property, send }
  })
}

describe.skipIf(skipWithoutPostgres)("segments", () => {
  test("saves a segment, counts it and keeps the first N", async () => {
    await using client = await createClient()

    const created = await client.send<SegmentBody>("POST", "/segments", {
      name: "Warm-up cohort",
      filter: VERIFIED_READERS,
      sort: { field: "signedUpAt", direction: "desc" },
      limit: 2,
    })
    expect(created.status).toBe(201)
    expect(created.body).toMatchObject({
      name: "Warm-up cohort",
      filter: VERIFIED_READERS,
      sort: { field: "signedUpAt", direction: "desc" },
      limit: 2,
    })

    const counted = await client.send("GET", `/segments/${created.body.id}/count`)
    expect(counted).toEqual({ status: 200, body: { matched: 3, count: 2 } })

    const updated = await client.send<SegmentBody>("PATCH", `/segments/${created.body.id}`, {
      limit: null,
    })
    expect(updated.body.limit).toBeNull()
    expect((await client.send("GET", `/segments/${created.body.id}/count`)).body).toEqual({
      matched: 3,
      count: 3,
    })

    const listed = await client.send<{ data: SegmentBody[] }>("GET", "/segments")
    expect(listed.body.data.map(segment => segment.id)).toEqual([created.body.id])

    expect((await client.send("DELETE", `/segments/${created.body.id}`)).status).toBe(200)
    expect((await client.send("GET", `/segments/${created.body.id}`)).status).toBe(404)
  })

  test("counts an unsaved filter without storing it", async () => {
    await using client = await createClient()

    const preview = await client.send("POST", "/segments/preview", {
      filter: VERIFIED_READERS,
      limit: 10,
    })

    expect(preview).toEqual({ status: 200, body: { matched: 3, count: 3 } })
    expect(await db.$count(segments, eq(segments.workspaceId, client.workspaceId))).toBe(0)
  })

  test("refuses a filter the schema does not take, naming where each issue sits", async () => {
    await using client = await createClient()

    const refused = await client.send<ErrorBody>("POST", "/segments", {
      name: "Broken",
      filter: {
        match: "any",
        conditions: [
          { field: "property", property: "plan", operator: "eq", value: "pro" },
          {
            match: "all",
            conditions: [{ field: "lastClickedAt", operator: "withinDays", value: 0 }],
          },
        ],
      },
    })
    const malformed = await client.send("POST", "/segments/preview", {
      filter: { match: "all", conditions: [{ field: "email", operator: "eq", value: "x" }] },
    })

    expect(refused.status).toBe(400)
    expect(refused.body.data?.issues.map(issue => issue.path)).toEqual([[0], [1, 0]])
    expect(malformed.status).toBe(400)
    expect(await db.$count(segments, eq(segments.workspaceId, client.workspaceId))).toBe(0)
  })

  test("answers 409 for a name the workspace has, and for a count after its property is gone", async () => {
    await using client = await createClient()
    const created = await client.send<SegmentBody>("POST", "/segments", {
      name: "Readers",
      filter: VERIFIED_READERS,
    })

    const repeated = await client.send("POST", "/segments", {
      name: "Readers",
      filter: VERIFIED_READERS,
    })
    expect(repeated.status).toBe(409)

    await deleteContactProperty({ workspaceId: client.workspaceId, id: client.property.id })
    const stale = await client.send<ErrorBody>("GET", `/segments/${created.body.id}/count`)
    expect(stale.status).toBe(409)
    expect(stale.body.data?.issues).toHaveLength(1)
  })

  test("keeps who a segment selects while a broadcast that names it waits or sends", async () => {
    await using client = await createClient()
    const created = await client.send<SegmentBody>("POST", "/segments", {
      name: "Warm-up cohort",
      filter: VERIFIED_READERS,
      limit: 2,
    })
    const broadcast = requireRow(
      await db
        .insert(broadcasts)
        .values({
          workspaceId: client.workspaceId,
          subject: "Issue 1",
          body: "Hello",
          segmentId: created.body.id,
          status: "approved",
        })
        .returning(),
    )

    const limited = await client.send("PATCH", `/segments/${created.body.id}`, { limit: 5 })
    const deleted = await client.send("DELETE", `/segments/${created.body.id}`)
    const renamed = await client.send<SegmentBody>("PATCH", `/segments/${created.body.id}`, {
      name: "First cohort",
    })
    await db.update(broadcasts).set({ status: "sent" }).where(eq(broadcasts.id, broadcast.id))
    const afterSend = await client.send<SegmentBody>("PATCH", `/segments/${created.body.id}`, {
      limit: 5,
    })

    expect(limited.status).toBe(409)
    expect((limited.body as ErrorBody).message).toContain('"Issue 1" (approved)')
    expect(deleted.status).toBe(409)
    expect(renamed.body.name).toBe("First cohort")
    expect(afterSend.body.limit).toBe(5)
  })

  test("needs the contacts scope, and reaches only the key's own workspace", async () => {
    await using client = await createClient()
    await using other = await createTestWorkspace()
    const sender = await createTestKey(client.workspaceId, ["send"])
    const otherKey = await createTestKey(other.workspace.id, ["contacts"])
    const created = await client.send<SegmentBody>("POST", "/segments", {
      name: "Readers",
      filter: VERIFIED_READERS,
    })

    expect((await client.send("GET", "/segments", undefined, sender.token)).status).toBe(403)
    expect(
      (await client.send("GET", `/segments/${created.body.id}`, undefined, otherKey.token)).status,
    ).toBe(404)
  })
})
