import { describe, expect, test } from "bun:test"
import { db } from "@chute/database"
import {
  contacts as contactTable,
  subscriptions,
  suppressions,
  topics,
  workspaces,
} from "@chute/database/schema"
import { skipWithoutPostgres } from "@chute/database/test-postgres"
import { insertTestRow } from "@chute/database/test-rows"
import { createTestWorkspace } from "@chute/database/test-workspace"
import { eq } from "drizzle-orm"
import { app } from "../app"
import { createTestKey, requestJson, requestRpc, signUpTestPerson } from "../test-api"

interface TopicBody {
  id: string
  key: string
  name: string
  defaultSubscribed: boolean
}

interface SubscriptionBody {
  topic: TopicBody
  status: string | null
  source: string | null
  isSubscribed: boolean
}

/** A workspace with an `admin` and `contacts` key and a send helper on its `/v1` paths. */
async function createClient() {
  return await createTestWorkspace(async fixture => {
    const { token } = await createTestKey(fixture.workspace.id, ["admin", "contacts"])
    const path = `/v1/workspaces/${fixture.workspace.slug}`

    async function send<T>(method: string, suffix: string, body?: unknown, sendToken = token) {
      return await requestJson<T>(`${path}${suffix}`, { method, token: sendToken, body })
    }

    return { ...fixture, token, send }
  })
}

const NEWSLETTER = { key: "newsletter", name: "Newsletter", kind: "marketing" }

const WEEKLY_REPORT = {
  key: "weekly-report",
  name: "Weekly report",
  kind: "notification",
  defaultSubscribed: true,
}

describe.skipIf(skipWithoutPostgres)("topics", () => {
  test("refuses a default-on marketing topic", async () => {
    await using client = await createClient()

    const created = await client.send("POST", "/topics", { ...NEWSLETTER, defaultSubscribed: true })

    expect(created.status).toBe(400)
    expect(await db.$count(topics, eq(topics.workspaceId, client.workspace.id))).toBe(0)
  })

  test("refuses a key that breaks the rule and a key the workspace already has", async () => {
    await using client = await createClient()

    const invalid = await client.send("POST", "/topics", { ...NEWSLETTER, key: "News Letter" })
    await client.send("POST", "/topics", NEWSLETTER)
    const repeated = await client.send("POST", "/topics", NEWSLETTER)

    expect(invalid.status).toBe(400)
    expect(repeated.status).toBe(409)
  })

  test("answers 403 to a key without the admin scope", async () => {
    await using client = await createClient()
    const { token } = await createTestKey(client.workspace.id, ["contacts"])

    const created = await client.send("POST", "/topics", NEWSLETTER, token)

    expect(created.status).toBe(403)
  })

  test("creates opt-in by default, lists and renames a topic", async () => {
    await using client = await createClient()

    const created = await client.send<TopicBody>("POST", "/topics", NEWSLETTER)
    expect(created.status).toBe(201)
    expect(created.body).toMatchObject({ key: "newsletter", defaultSubscribed: false })
    expect(created.body.id).toStartWith("topic_")

    const renamed = await client.send<TopicBody>("PATCH", `/topics/${created.body.id}`, {
      name: "Monthly letter",
    })
    expect(renamed.body).toMatchObject({ key: "newsletter", name: "Monthly letter" })

    const listed = await client.send<{ data: TopicBody[] }>("GET", "/topics")
    expect(listed.body.data.map(topic => topic.name)).toEqual(["Monthly letter"])
  })

  test("refuses an API key the deletion, whatever its scopes, and keeps the topic", async () => {
    await using client = await createClient()
    const created = await client.send<TopicBody>("POST", "/topics", NEWSLETTER)

    const deleted = await client.send("DELETE", `/topics/${created.body.id}`)

    expect(deleted.status).toBe(403)
    const listed = await client.send<{ data: TopicBody[] }>("GET", "/topics")
    expect(listed.body.data.map(topic => topic.key)).toEqual(["newsletter"])
  })

  test("deletes a topic for a signed-in person, then refuses its key to a new topic", async () => {
    await using client = await createClient()
    await using person = await signUpTestPerson()
    const created = await client.send<TopicBody>("POST", "/topics", NEWSLETTER)

    async function deleteAsPerson() {
      return await requestRpc("topics/delete", person.cookie, {
        workspace: client.workspace.id,
        topicId: created.body.id,
      })
    }

    expect((await deleteAsPerson()).status).toBe(200)
    expect((await deleteAsPerson()).status).toBe(404)
    const listed = await client.send<{ data: TopicBody[] }>("GET", "/topics")
    expect(listed.body.data).toEqual([])
    const recreated = await client.send<{ message: string }>("POST", "/topics", NEWSLETTER)
    expect(recreated.status).toBe(409)
    expect(recreated.body.message).toContain("deleted")
  })
})

describe.skipIf(skipWithoutPostgres)("subscriptions", () => {
  test("answers 404 for a contact of another workspace", async () => {
    await using client = await createClient()
    await using other = await createTestWorkspace()
    const contact = await insertTestRow(contactTable, {
      workspaceId: other.workspace.id,
      email: "reader@example.com",
    })

    const listed = await client.send("GET", `/contacts/${contact.id}/subscriptions`)

    expect(listed.status).toBe(404)
  })

  test("refuses an unknown topic and changes nothing", async () => {
    await using client = await createClient()
    await client.send("POST", "/topics", NEWSLETTER)
    await db
      .insert(contactTable)
      .values({ workspaceId: client.workspace.id, email: "reader@example.com" })

    const changed = await client.send("PATCH", "/contacts/reader@example.com/subscriptions", {
      subscriptions: [
        { topic: "newsletter", status: "subscribed" },
        { topic: "missing", status: "subscribed" },
      ],
    })

    expect(changed.status).toBe(400)
    expect(await db.$count(subscriptions, eq(subscriptions.workspaceId, client.workspace.id))).toBe(
      0,
    )
  })

  for (const status of ["complained", "unsubscribed"] as const) {
    test(`refuses to subscribe a contact who ${status}`, async () => {
      await using client = await createClient()
      await client.send("POST", "/topics", NEWSLETTER)
      await db
        .insert(contactTable)
        .values({ workspaceId: client.workspace.id, email: "reader@example.com", status })

      const changed = await client.send("PATCH", "/contacts/reader@example.com/subscriptions", {
        subscriptions: [{ topic: "newsletter", status: "subscribed" }],
      })

      expect(changed.status).toBe(409)
      expect(
        await db.$count(subscriptions, eq(subscriptions.workspaceId, client.workspace.id)),
      ).toBe(0)
    })
  }

  test("refuses a topic named twice", async () => {
    await using client = await createClient()
    await client.send("POST", "/topics", NEWSLETTER)
    await db
      .insert(contactTable)
      .values({ workspaceId: client.workspace.id, email: "reader@example.com" })

    const changed = await client.send("PATCH", "/contacts/reader@example.com/subscriptions", {
      subscriptions: [
        { topic: "newsletter", status: "subscribed" },
        { topic: "newsletter", status: "unsubscribed" },
      ],
    })

    expect(changed.status).toBe(400)
  })

  test("lists each topic's default, then the choice an API key made", async () => {
    await using client = await createClient()
    await client.send("POST", "/topics", NEWSLETTER)
    await client.send("POST", "/topics", WEEKLY_REPORT)
    await db
      .insert(contactTable)
      .values({ workspaceId: client.workspace.id, email: "reader@example.com" })
    const path = "/contacts/reader@example.com/subscriptions"

    const before = await client.send<{ data: SubscriptionBody[] }>("GET", path)
    expect(
      before.body.data.map(entry => [entry.topic.key, entry.status, entry.isSubscribed]),
    ).toEqual([
      ["newsletter", null, false],
      ["weekly-report", null, true],
    ])

    const after = await client.send<{ data: SubscriptionBody[] }>("PATCH", path, {
      subscriptions: [
        { topic: "newsletter", status: "subscribed" },
        { topic: "weekly-report", status: "unsubscribed" },
      ],
    })
    expect(after.status).toBe(200)
    expect(
      after.body.data.map(entry => [
        entry.topic.key,
        entry.status,
        entry.source,
        entry.isSubscribed,
      ]),
    ).toEqual([
      ["newsletter", "subscribed", "api", true],
      ["weekly-report", "unsubscribed", "api", false],
    ])
  })

  test("reads each topic's default for an address without a contact, and creates none", async () => {
    await using client = await createClient()
    await client.send("POST", "/topics", NEWSLETTER)
    await client.send("POST", "/topics", WEEKLY_REPORT)

    const listed = await client.send<{ data: SubscriptionBody[] }>(
      "GET",
      "/contacts/Reader@Example.com/subscriptions",
    )
    const unknownId = await client.send("GET", "/contacts/ct_missing/subscriptions")

    expect(listed.status).toBe(200)
    expect(
      listed.body.data.map(entry => [entry.topic.key, entry.status, entry.isSubscribed]),
    ).toEqual([
      ["newsletter", null, false],
      ["weekly-report", null, true],
    ])
    expect(unknownId.status).toBe(404)
    expect(await db.$count(contactTable, eq(contactTable.workspaceId, client.workspace.id))).toBe(0)
  })

  test("creates the contact of an address the first time a choice is set", async () => {
    await using client = await createClient()
    await client.send("POST", "/topics", WEEKLY_REPORT)

    const changed = await client.send<{ data: SubscriptionBody[] }>(
      "PATCH",
      "/contacts/Reader@Example.com/subscriptions",
      { subscriptions: [{ topic: "weekly-report", status: "unsubscribed" }] },
    )
    const unknownId = await client.send("PATCH", "/contacts/ct_missing/subscriptions", {
      subscriptions: [{ topic: "weekly-report", status: "unsubscribed" }],
    })

    expect(changed.status).toBe(200)
    expect(changed.body.data.map(entry => [entry.status, entry.isSubscribed])).toEqual([
      ["unsubscribed", false],
    ])
    expect(unknownId.status).toBe(404)
    const contacts = await db
      .select()
      .from(contactTable)
      .where(eq(contactTable.workspaceId, client.workspace.id))
    expect(contacts).toMatchObject([
      { email: "reader@example.com", status: "active", source: "api" },
    ])
  })

  test("creates a suppressed address as complained and refuses to subscribe it", async () => {
    await using client = await createClient()
    await client.send("POST", "/topics", WEEKLY_REPORT)
    await db.insert(suppressions).values({
      workspaceId: client.workspace.id,
      email: "reader@example.com",
      reason: "complaint",
    })

    const changed = await client.send("PATCH", "/contacts/reader@example.com/subscriptions", {
      subscriptions: [{ topic: "weekly-report", status: "subscribed" }],
    })

    expect(changed.status).toBe(409)
    const [contact] = await db
      .select()
      .from(contactTable)
      .where(eq(contactTable.workspaceId, client.workspace.id))
      .limit(1)
    expect(contact?.status).toBe("complained")
  })

  test("reads a complained address without a contact as off, and creates none", async () => {
    await using client = await createClient()
    await client.send("POST", "/topics", WEEKLY_REPORT)
    await db.insert(suppressions).values({
      workspaceId: client.workspace.id,
      email: "reader@example.com",
      reason: "complaint",
    })

    const listed = await client.send<{ data: SubscriptionBody[] }>(
      "GET",
      "/contacts/Reader@Example.com/subscriptions",
    )

    expect(listed.body.data.map(entry => [entry.status, entry.isSubscribed])).toEqual([
      [null, false],
    ])
    expect(await db.$count(contactTable, eq(contactTable.workspaceId, client.workspace.id))).toBe(0)
  })

  test("subscribes a bounced contact, since a bounce is no opt-out", async () => {
    await using client = await createClient()
    await client.send("POST", "/topics", WEEKLY_REPORT)
    await db
      .insert(suppressions)
      .values({ workspaceId: client.workspace.id, email: "reader@example.com", reason: "bounce" })

    const changed = await client.send<{ data: SubscriptionBody[] }>(
      "PATCH",
      "/contacts/reader@example.com/subscriptions",
      { subscriptions: [{ topic: "weekly-report", status: "subscribed" }] },
    )

    expect(changed.status).toBe(200)
    expect(changed.body.data.map(entry => [entry.status, entry.isSubscribed])).toEqual([
      ["subscribed", true],
    ])
    const [contact] = await db
      .select()
      .from(contactTable)
      .where(eq(contactTable.workspaceId, client.workspace.id))
      .limit(1)
    expect(contact?.status).toBe("bounced")
  })

  test("refuses an unknown topic before it creates a contact", async () => {
    await using client = await createClient()

    const changed = await client.send("PATCH", "/contacts/reader@example.com/subscriptions", {
      subscriptions: [{ topic: "missing", status: "subscribed" }],
    })

    expect(changed.status).toBe(400)
    expect(await db.$count(contactTable, eq(contactTable.workspaceId, client.workspace.id))).toBe(0)
  })
})

describe.skipIf(skipWithoutPostgres)("preferences URL", () => {
  test("refuses a workspace without a public domain, and creates no contact", async () => {
    await using client = await createClient()

    const created = await client.send("POST", "/contacts/reader@example.com/preferences-url")

    expect(created.status).toBe(400)
    expect(await db.$count(contactTable, eq(contactTable.workspaceId, client.workspace.id))).toBe(0)
  })

  test("answers 403 to a key without the contacts scope", async () => {
    await using client = await createClient()
    const { token } = await createTestKey(client.workspace.id, ["send"])

    const created = await client.send(
      "POST",
      "/contacts/reader@example.com/preferences-url",
      undefined,
      token,
    )

    expect(created.status).toBe(403)
  })

  test("signs a link to the preferences page, creating the contact of a new address", async () => {
    await using client = await createClient()
    const publicDomain = `${client.workspace.slug}.news.example.com`
    await db.update(workspaces).set({ publicDomain }).where(eq(workspaces.id, client.workspace.id))
    await client.send("POST", "/topics", WEEKLY_REPORT)

    const first = await client.send<{ url: string }>(
      "POST",
      "/contacts/reader@example.com/preferences-url",
    )
    const second = await client.send<{ url: string }>(
      "POST",
      "/contacts/reader@example.com/preferences-url",
    )
    const unknownId = await client.send("POST", "/contacts/ct_missing/preferences-url")

    expect(first.status).toBe(200)
    expect(first.body.url).toStartWith(`https://${publicDomain}/preferences/`)
    expect(second.body.url).toBe(first.body.url)
    expect(unknownId.status).toBe(404)
    expect(await db.$count(contactTable, eq(contactTable.workspaceId, client.workspace.id))).toBe(1)

    const page = await app.request(first.body.url)
    expect(page.status).toBe(200)
    expect(await page.text()).toContain("reader@example.com")
  })
})
