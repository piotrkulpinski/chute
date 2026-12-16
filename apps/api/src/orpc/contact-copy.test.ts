import { describe, expect, test } from "bun:test"
import { db, requireRow } from "@chute/database"
import { createContactProperty } from "@chute/database/contact-properties"
import {
  consents,
  contacts,
  subscriptions,
  suppressions as suppressionTable,
  topics,
} from "@chute/database/schema"
import { createTestDisposableDomain, createTestDomain } from "@chute/database/test-address-checks"
import { skipWithoutPostgres } from "@chute/database/test-postgres"
import { createTestWorkspace } from "@chute/database/test-workspace"
import { and, eq, inArray } from "drizzle-orm"
import { createTestKey, requestJson } from "../test-api"

interface CopyBody {
  dryRun: boolean
  created: number
  unsubscribed: number
  kept: number
  suppressed: number
  rejected: { row: number; email?: string; errors: string[]; reason?: string }[]
}

/**
 * A workspace with a newsletter, the `source` and `verification` properties a list carries from
 * the tool it leaves, and an `admin` key with a helper that posts to its copy path.
 */
async function createCopyClient() {
  return await createTestWorkspace(async fixture => {
    const workspaceId = fixture.workspace.id
    await db
      .insert(topics)
      .values({ workspaceId, key: "newsletter", name: "Newsletter", kind: "marketing" })
    await createContactProperty({
      workspaceId,
      name: "signup_source",
      type: "string",
      label: "Signup source",
      options: [],
    })
    await createContactProperty({
      workspaceId,
      name: "verification",
      type: "enum",
      label: "Verification",
      options: ["valid", "risky"],
    })
    const { token } = await createTestKey(workspaceId, ["admin"])

    async function copy(body: object, key = token) {
      return await requestJson<CopyBody>(`/v1/workspaces/${fixture.workspace.slug}/contacts/copy`, {
        method: "POST",
        token: key,
        body: { topics: ["newsletter"], ...body },
      })
    }

    return { ...fixture, workspaceId, copy }
  })
}

/** Everything a copy may write in the workspace, to compare before and after a run. */
async function readWorkspaceState(workspaceId: string, emails: string[]) {
  return {
    contacts: await db
      .select()
      .from(contacts)
      .where(eq(contacts.workspaceId, workspaceId))
      .orderBy(contacts.email),
    consents: await db
      .select()
      .from(consents)
      .where(eq(consents.workspaceId, workspaceId))
      .orderBy(consents.email),
    subscriptions: await db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.workspaceId, workspaceId))
      .orderBy(subscriptions.contactId, subscriptions.topicId),
    suppressions: await db
      .select()
      .from(suppressionTable)
      .where(inArray(suppressionTable.email, emails))
      .orderBy(suppressionTable.email),
  }
}

/** The contact's newsletter choice, or undefined without a contact or a row. */
async function getNewsletterStatus(workspaceId: string, email: string) {
  const [row] = await db
    .select({ status: subscriptions.status })
    .from(subscriptions)
    .innerJoin(contacts, eq(subscriptions.contactId, contacts.id))
    .innerJoin(topics, eq(subscriptions.topicId, topics.id))
    .where(
      and(
        eq(subscriptions.workspaceId, workspaceId),
        eq(contacts.email, email),
        eq(topics.key, "newsletter"),
      ),
    )
    .limit(1)
  return row?.status
}

async function getContactHistory(contactId: string) {
  const consentRows = await db.select().from(consents).where(eq(consents.contactId, contactId))
  const subscriptionRows = await db
    .select({
      status: subscriptions.status,
      source: subscriptions.source,
      topic: { key: topics.key },
    })
    .from(subscriptions)
    .innerJoin(topics, eq(topics.id, subscriptions.topicId))
    .where(eq(subscriptions.contactId, contactId))
  return { consents: consentRows, subscriptions: subscriptionRows }
}

describe.skipIf(skipWithoutPostgres)("POST /contacts/copy", () => {
  test("copies a list once: new contacts with import consent, suppressions, kept contacts", async () => {
    await using client = await createCopyClient()
    await using disposable = await createTestDisposableDomain()
    const domain = createTestDomain()
    function address(name: string) {
      return `${name}@${domain}`
    }
    const stored = requireRow(
      await db
        .insert(contacts)
        .values({ workspaceId: client.workspaceId, email: address("stored"), firstName: "Old" })
        .returning(),
    )
    const storedBounced = requireRow(
      await db
        .insert(contacts)
        .values({ workspaceId: client.workspaceId, email: address("stored-bounced") })
        .returning(),
    )
    const csv = [
      "email,first_name,signup_source,verification,subscribed_at,status",
      `${address("ada")},Ada,web,valid,2025-03-01T10:00:00Z,subscribed`,
      `${address("bob")},,submit,risky,,`,
      `${address("gone")},,web,,,unsubscribed`,
      `${address("bounced")},,,,,bounced`,
      `${address("spam")},,,,,complained`,
      `${address("stored")},New,web,,,unsubscribed`,
      `${address("stored-bounced")},,,,,bounced`,
      `${address("twice")},,web,,2025-05-01T00:00:00Z,subscribed`,
      `${address("twice")},,web,,2025-01-01T00:00:00Z,unsubscribed`,
      `reader@${disposable.domain},,web,,,subscribed`,
      `${address("odd")},,web,,,maybe`,
    ].join("\n")
    const emails = csv.split("\n").map(line => line.split(",")[0] ?? "")
    const before = await readWorkspaceState(client.workspaceId, emails)

    const dryRun = await client.copy({ csv, dryRun: true })

    expect(dryRun.status).toBe(200)
    const counts = { created: 2, unsubscribed: 3, kept: 0, suppressed: 3 }
    expect(dryRun.body).toMatchObject({ dryRun: true, ...counts })
    expect(dryRun.body.rejected).toEqual([
      {
        row: 11,
        email: `reader@${disposable.domain}`,
        errors: [expect.any(String)],
        reason: "disposable",
      },
      { row: 12, email: address("odd"), errors: [expect.stringContaining('"maybe"')] },
    ])
    expect(await readWorkspaceState(client.workspaceId, emails)).toEqual(before)

    const run = await client.copy({ csv })

    expect(run.body).toEqual({ ...dryRun.body, dryRun: false })
    const ada = requireRow(
      await db
        .select()
        .from(contacts)
        .where(
          and(eq(contacts.workspaceId, client.workspaceId), eq(contacts.email, address("ada"))),
        )
        .limit(1),
    )
    expect(ada).toMatchObject({
      status: "active",
      firstName: "Ada",
      source: "import",
      properties: { signup_source: "web", verification: "valid" },
    })
    const history = await getContactHistory(ada.id)
    expect(history.consents).toMatchObject([
      {
        method: "import",
        topicKeys: ["newsletter"],
        requestedAt: new Date("2025-03-01T10:00:00Z"),
        confirmedAt: new Date("2025-03-01T10:00:00Z"),
        emailedAt: null,
      },
    ])
    expect(history.subscriptions).toMatchObject([
      { status: "subscribed", source: "api", topic: { key: "newsletter" } },
    ])

    const gone = requireRow(
      await db
        .select()
        .from(contacts)
        .where(
          and(eq(contacts.workspaceId, client.workspaceId), eq(contacts.email, address("gone"))),
        )
        .limit(1),
    )
    // Leaving a list blocks its topics only, so a notification topic still reaches the contact.
    expect(gone.status).toBe("active")
    const goneHistory = await getContactHistory(gone.id)
    expect(goneHistory.consents).toEqual([])
    expect(goneHistory.subscriptions).toMatchObject([{ status: "unsubscribed", source: "api" }])
    expect(await getNewsletterStatus(client.workspaceId, address("twice"))).toBe("unsubscribed")

    // A stored contact keeps every field: an unsubscribe opts it out, and a bounce suppresses it.
    expect(
      requireRow(await db.select().from(contacts).where(eq(contacts.id, stored.id)).limit(1)),
    ).toEqual(stored)
    expect(await getNewsletterStatus(client.workspaceId, address("stored"))).toBe("unsubscribed")
    expect(
      requireRow(
        await db.select().from(contacts).where(eq(contacts.id, storedBounced.id)).limit(1),
      ),
    ).toMatchObject({
      status: "bounced",
    })
    const suppressions = await db
      .select()
      .from(suppressionTable)
      .where(
        inArray(suppressionTable.email, [
          address("bounced"),
          address("spam"),
          address("stored-bounced"),
        ]),
      )
      .orderBy(suppressionTable.email)
    expect(suppressions).toMatchObject([
      { email: address("bounced"), reason: "bounce", workspaceId: null },
      { email: address("spam"), reason: "complaint", workspaceId: client.workspaceId },
      { email: address("stored-bounced"), reason: "bounce", workspaceId: null },
    ])
    expect(
      await db.$count(
        contacts,
        and(
          eq(contacts.workspaceId, client.workspaceId),
          inArray(contacts.email, [address("bounced")]),
        ),
      ),
    ).toBe(0)

    const afterFirst = await readWorkspaceState(client.workspaceId, emails)
    const again = await client.copy({ csv })

    expect(again.body).toMatchObject({ created: 0, unsubscribed: 3, kept: 2, suppressed: 3 })
    expect(await readWorkspaceState(client.workspaceId, emails)).toEqual(afterFirst)
  })

  test("stores nothing for a new address a suppression already covers", async () => {
    await using client = await createCopyClient()
    const email = `reader@${createTestDomain()}`
    await db
      .insert(suppressionTable)
      .values({ workspaceId: client.workspaceId, email, reason: "complaint" })

    const response = await client.copy({ csv: `email\n${email}\n` })

    expect(response.body).toMatchObject({ created: 0, suppressed: 1 })
    expect(await db.$count(contacts, eq(contacts.workspaceId, client.workspaceId))).toBe(0)
  })

  test("refuses a key without the admin scope, no topic, an unknown topic or column", async () => {
    await using client = await createCopyClient()
    const { token } = await createTestKey(client.workspaceId, ["contacts"])

    const contactsKey = await client.copy({ csv: "email\nreader@example.com\n" }, token)
    const noTopic = await client.copy({ csv: "email\nreader@example.com\n", topics: [] })
    const unknownTopic = await client.copy({ csv: "email\nreader@example.com\n", topics: ["x"] })
    const unknownColumn = await client.copy({
      csv: "email\nreader@example.com\n",
      mapping: { email: "email", state: "status" },
    })

    expect(contactsKey.status).toBe(403)
    expect(noTopic.status).toBe(400)
    expect(unknownTopic.status).toBe(400)
    expect(unknownColumn.status).toBe(400)
    expect(await db.$count(contacts, eq(contacts.workspaceId, client.workspaceId))).toBe(0)
  })

  test("lets a later call unsubscribe a contact an earlier call subscribed, never the reverse", async () => {
    await using client = await createCopyClient()
    const email = `reader@${createTestDomain()}`

    const subscribed = await client.copy({ csv: `email,status\n${email},subscribed\n` })
    const unsubscribed = await client.copy({ csv: `email,status\n${email},unsubscribed\n` })
    const again = await client.copy({ csv: `email,status\n${email},subscribed\n` })

    expect(subscribed.body).toMatchObject({ created: 1 })
    expect(unsubscribed.body).toMatchObject({ unsubscribed: 1, kept: 0 })
    expect(again.body).toMatchObject({ kept: 1, created: 0 })
    expect(await getNewsletterStatus(client.workspaceId, email)).toBe("unsubscribed")
    const contact = requireRow(
      await db
        .select()
        .from(contacts)
        .where(and(eq(contacts.workspaceId, client.workspaceId), eq(contacts.email, email)))
        .limit(1),
    )
    expect(contact.status).toBe("active")
  })

  test("keeps an unsubscribe made in Chute when the copy runs again", async () => {
    await using client = await createCopyClient()
    const email = `reader@${createTestDomain()}`
    const csv = `email,status\n${email},subscribed\n`
    await client.copy({ csv })
    const contact = requireRow(
      await db
        .select({ id: contacts.id })
        .from(contacts)
        .where(and(eq(contacts.workspaceId, client.workspaceId), eq(contacts.email, email))),
    )
    await db
      .update(subscriptions)
      .set({ status: "unsubscribed", source: "one_click" })
      .where(eq(subscriptions.contactId, contact.id))

    const again = await client.copy({ csv })

    expect(again.body).toMatchObject({ kept: 1, created: 0 })
    const row = requireRow(
      await db.select().from(subscriptions).where(eq(subscriptions.contactId, contact.id)),
    )
    expect(row).toMatchObject({ status: "unsubscribed", source: "one_click" })
  })

  test("ends the same whichever order a list's chunks arrive in", async () => {
    for (const order of ["subscribed first", "unsubscribed first"]) {
      await using client = await createCopyClient()
      const domain = createTestDomain()
      const first = `email,status\nsplit@${domain},subscribed\nonly@${domain},subscribed\n`
      const second = `email,status\nsplit@${domain},unsubscribed\n`
      const chunks = order === "subscribed first" ? [first, second] : [second, first]

      for (const csv of chunks) await client.copy({ csv })

      expect(await getNewsletterStatus(client.workspaceId, `split@${domain}`)).toBe("unsubscribed")
      expect(await getNewsletterStatus(client.workspaceId, `only@${domain}`)).toBe("subscribed")
    }
  })

  test("stores nothing for an address a bounce in another workspace suppressed", async () => {
    await using client = await createCopyClient()
    await using other = await createTestWorkspace()
    const email = `reader@${createTestDomain()}`
    await db
      .insert(suppressionTable)
      .values({ workspaceId: null, sourceWorkspaceId: other.workspace.id, email, reason: "bounce" })

    const response = await client.copy({ csv: `email,status\n${email},subscribed\n` })

    expect(response.body).toMatchObject({ created: 0, suppressed: 1 })
    expect(await db.$count(contacts, eq(contacts.workspaceId, client.workspaceId))).toBe(0)
  })
})
