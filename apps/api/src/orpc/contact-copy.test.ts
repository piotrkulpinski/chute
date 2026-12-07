import { describe, expect, test } from "bun:test"
import { db } from "@chute/database"
import { createContactProperty } from "@chute/database/contact-properties"
import { createTestDisposableDomain, createTestDomain } from "@chute/database/test-address-checks"
import { skipWithoutPostgres } from "@chute/database/test-postgres"
import { createTestWorkspace } from "@chute/database/test-workspace"
import { createTestKey, requestApp } from "../test-api"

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
    await db.topic.create({
      data: { workspaceId, key: "newsletter", name: "Newsletter", kind: "marketing" },
    })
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
      const response = await requestApp(`/v1/workspaces/${fixture.workspace.slug}/contacts/copy`, {
        method: "POST",
        token: key,
        body: { topics: ["newsletter"], ...body },
      })
      return { status: response.status, body: (await response.json()) as CopyBody }
    }

    return { ...fixture, workspaceId, copy }
  })
}

/** Everything a copy may write in the workspace, to compare before and after a run. */
async function readWorkspaceState(workspaceId: string, emails: string[]) {
  return {
    contacts: await db.contact.findMany({ where: { workspaceId }, orderBy: { email: "asc" } }),
    consents: await db.consent.findMany({ where: { workspaceId }, orderBy: { email: "asc" } }),
    subscriptions: await db.subscription.findMany({
      where: { workspaceId },
      orderBy: [{ contactId: "asc" }, { topicId: "asc" }],
    }),
    suppressions: await db.suppression.findMany({
      where: { email: { in: emails } },
      orderBy: { email: "asc" },
    }),
  }
}

/** The contact's newsletter choice, or undefined without a contact or a row. */
async function getNewsletterStatus(workspaceId: string, email: string) {
  const row = await db.subscription.findFirst({
    where: { workspaceId, contact: { email }, topic: { key: "newsletter" } },
    select: { status: true },
  })
  return row?.status
}

describe.skipIf(skipWithoutPostgres)("POST /contacts/copy", () => {
  test("copies a list once: new contacts with import consent, suppressions, kept contacts", async () => {
    await using client = await createCopyClient()
    await using disposable = await createTestDisposableDomain()
    const domain = createTestDomain()
    function address(name: string) {
      return `${name}@${domain}`
    }
    const stored = await db.contact.create({
      data: { workspaceId: client.workspaceId, email: address("stored"), firstName: "Old" },
    })
    const storedBounced = await db.contact.create({
      data: { workspaceId: client.workspaceId, email: address("stored-bounced") },
    })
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
    const ada = await db.contact.findUniqueOrThrow({
      where: { workspaceId_email: { workspaceId: client.workspaceId, email: address("ada") } },
      include: { consents: true, subscriptions: { include: { topic: true } } },
    })
    expect(ada).toMatchObject({
      status: "active",
      firstName: "Ada",
      source: "import",
      properties: { signup_source: "web", verification: "valid" },
    })
    expect(ada.consents).toMatchObject([
      {
        method: "import",
        topicKeys: ["newsletter"],
        requestedAt: new Date("2025-03-01T10:00:00Z"),
        confirmedAt: new Date("2025-03-01T10:00:00Z"),
        emailedAt: null,
      },
    ])
    expect(ada.subscriptions).toMatchObject([
      { status: "subscribed", source: "api", topic: { key: "newsletter" } },
    ])

    const gone = await db.contact.findUniqueOrThrow({
      where: { workspaceId_email: { workspaceId: client.workspaceId, email: address("gone") } },
      include: { consents: true, subscriptions: true },
    })
    // Leaving a list blocks its topics only, so a notification topic still reaches the contact.
    expect(gone).toMatchObject({ status: "active", consents: [] })
    expect(gone.subscriptions).toMatchObject([{ status: "unsubscribed", source: "api" }])
    expect(await getNewsletterStatus(client.workspaceId, address("twice"))).toBe("unsubscribed")

    // A stored contact keeps every field: an unsubscribe opts it out, and a bounce suppresses it.
    expect(await db.contact.findUniqueOrThrow({ where: { id: stored.id } })).toEqual(stored)
    expect(await getNewsletterStatus(client.workspaceId, address("stored"))).toBe("unsubscribed")
    expect(await db.contact.findUniqueOrThrow({ where: { id: storedBounced.id } })).toMatchObject({
      status: "bounced",
    })
    const suppressions = await db.suppression.findMany({
      where: { email: { in: [address("bounced"), address("spam"), address("stored-bounced")] } },
      orderBy: { email: "asc" },
    })
    expect(suppressions).toMatchObject([
      { email: address("bounced"), reason: "bounce", workspaceId: null },
      { email: address("spam"), reason: "complaint", workspaceId: client.workspaceId },
      { email: address("stored-bounced"), reason: "bounce", workspaceId: null },
    ])
    expect(
      await db.contact.count({
        where: { workspaceId: client.workspaceId, email: { in: [address("bounced")] } },
      }),
    ).toBe(0)

    const afterFirst = await readWorkspaceState(client.workspaceId, emails)
    const again = await client.copy({ csv })

    expect(again.body).toMatchObject({ created: 0, unsubscribed: 3, kept: 2, suppressed: 3 })
    expect(await readWorkspaceState(client.workspaceId, emails)).toEqual(afterFirst)
  })

  test("stores nothing for a new address a suppression already covers", async () => {
    await using client = await createCopyClient()
    const email = `reader@${createTestDomain()}`
    await db.suppression.create({
      data: { workspaceId: client.workspaceId, email, reason: "complaint" },
    })

    const response = await client.copy({ csv: `email\n${email}\n` })

    expect(response.body).toMatchObject({ created: 0, suppressed: 1 })
    expect(await db.contact.count({ where: { workspaceId: client.workspaceId } })).toBe(0)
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
    expect(await db.contact.count({ where: { workspaceId: client.workspaceId } })).toBe(0)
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
    const contact = await db.contact.findFirstOrThrow({
      where: { workspaceId: client.workspaceId, email },
    })
    expect(contact.status).toBe("active")
  })

  test("keeps an unsubscribe made in Chute when the copy runs again", async () => {
    await using client = await createCopyClient()
    const email = `reader@${createTestDomain()}`
    const csv = `email,status\n${email},subscribed\n`
    await client.copy({ csv })
    await db.subscription.updateMany({
      where: { workspaceId: client.workspaceId, contact: { email } },
      data: { status: "unsubscribed", source: "one_click" },
    })

    const again = await client.copy({ csv })

    expect(again.body).toMatchObject({ kept: 1, created: 0 })
    const row = await db.subscription.findFirstOrThrow({
      where: { workspaceId: client.workspaceId, contact: { email } },
    })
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
    await db.suppression.create({
      data: { workspaceId: null, sourceWorkspaceId: other.workspace.id, email, reason: "bounce" },
    })

    const response = await client.copy({ csv: `email,status\n${email},subscribed\n` })

    expect(response.body).toMatchObject({ created: 0, suppressed: 1 })
    expect(await db.contact.count({ where: { workspaceId: client.workspaceId } })).toBe(0)
  })
})
