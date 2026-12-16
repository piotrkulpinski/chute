import { describe, expect, test } from "bun:test"
import { DAY_MS, HOUR_MS } from "@underpin/utils"
import { and, eq, isNotNull } from "drizzle-orm"
import { confirmConsent, deleteUnconfirmedContacts, requestSubscription } from "./consents"
import { createContactProperty } from "./contact-properties"
import { db, requireRow } from "./index"
import {
  consents as consentTable,
  contacts,
  subscriptions as subscriptionTable,
  suppressions,
} from "./schema"
import { skipWithoutPostgres } from "./test-postgres"
import { createTestTopics } from "./test-topics"
import { createTestWorkspace } from "./test-workspace"
import { deleteTopic } from "./topics"

const EMAIL = "reader@example.com"

const EVIDENCE = {
  ipAddress: "203.0.113.7",
  userAgent: "Mozilla/5.0",
  pageUrl: "https://example.com/newsletter",
}

/** A workspace with an opt-in newsletter and a default-on weekly report. */
async function createFixture() {
  return await createTestWorkspace(async fixture => {
    const workspaceId = fixture.workspace.id
    const { newsletter, weeklyReport } = await createTestTopics(workspaceId)

    function request(email = EMAIL, topics = [newsletter]) {
      return requestSubscription({
        workspaceId,
        contact: { email, firstName: "Ada", source: "newsletter-form" },
        topics,
        evidence: EVIDENCE,
      })
    }

    return { fixture, workspaceId, newsletter, weeklyReport, request }
  })
}

/** A request that must have waited for confirmation, narrowed to its consent. */
async function getPendingRequest(promise: ReturnType<typeof requestSubscription>) {
  const request = await promise
  if (request.result !== "pending_confirmation") {
    throw new Error(`Expected a pending request, got ${request.result}`)
  }

  return request
}

async function countConsents(workspaceId: string) {
  return await db.$count(consentTable, eq(consentTable.workspaceId, workspaceId))
}

describe.skipIf(skipWithoutPostgres)("requestSubscription", () => {
  test("stores nothing for an address suppressed after a bounce or a complaint", async () => {
    const { fixture, workspaceId, request } = await createFixture()
    await using _ = fixture
    await db.insert(suppressions).values([
      { workspaceId, email: EMAIL, reason: "complaint" },
      { workspaceId, email: "bounced@example.com", reason: "bounce" },
    ])

    expect(await request()).toEqual({ result: "suppressed" })
    expect(await request("Bounced@Example.com")).toEqual({ result: "suppressed" })
    expect(await db.$count(contacts, eq(contacts.workspaceId, workspaceId))).toBe(0)
    expect(await countConsents(workspaceId)).toBe(0)
  })

  test("refuses properties that break the schema and stores nothing", async () => {
    const { fixture, workspaceId, newsletter } = await createFixture()
    await using _ = fixture
    await createContactProperty({
      workspaceId,
      name: "seats",
      type: "number",
      label: "Seats",
      options: [],
    })

    const request = await requestSubscription({
      workspaceId,
      contact: { email: EMAIL, properties: { seats: "many" } },
      topics: [newsletter],
      evidence: {},
    })

    expect(request.result).toBe("refused")
    expect(await countConsents(workspaceId)).toBe(0)
  })

  test("answers already_subscribed for an active contact subscribed to every topic", async () => {
    const { fixture, workspaceId, newsletter, weeklyReport, request } = await createFixture()
    await using _ = fixture
    const contact = requireRow(
      await db.insert(contacts).values({ workspaceId, email: EMAIL }).returning(),
    )
    await db.insert(subscriptionTable).values({
      workspaceId,
      contactId: contact.id,
      topicId: newsletter.id,
      status: "subscribed",
      source: "api",
    })

    // The default-on topic counts without a row.
    const result = await request(EMAIL, [newsletter, weeklyReport])

    expect(result).toMatchObject({ result: "already_subscribed", contact: { id: contact.id } })
    expect(await countConsents(workspaceId)).toBe(0)
  })

  test("creates a pending contact with its fields and a consent row with the evidence", async () => {
    const { fixture, request } = await createFixture()
    await using _ = fixture

    const { contact, consent } = await getPendingRequest(request("Reader@Example.com "))

    expect(contact).toMatchObject({
      email: EMAIL,
      status: "pending",
      firstName: "Ada",
      source: "newsletter-form",
    })
    expect(
      requireRow(
        await db.select().from(consentTable).where(eq(consentTable.id, consent.id)).limit(1),
      ),
    ).toMatchObject({
      contactId: contact.id,
      email: EMAIL,
      method: "double_opt_in",
      topicKeys: ["newsletter"],
      ...EVIDENCE,
      confirmedAt: null,
    })
    expect(await db.$count(subscriptionTable, eq(subscriptionTable.contactId, contact.id))).toBe(0)
  })

  test("stores a request within the hour, for any topics, without mailing it", async () => {
    const { fixture, workspaceId, newsletter, weeklyReport } = await createFixture()
    await using _ = fixture
    const first = await getPendingRequest(
      requestSubscription({
        workspaceId,
        contact: { email: EMAIL, firstName: "Ada" },
        topics: [newsletter],
        evidence: {},
      }),
    )

    const repeated = await getPendingRequest(
      requestSubscription({
        workspaceId,
        contact: { email: EMAIL, firstName: "Someone else" },
        topics: [weeklyReport],
        evidence: {},
      }),
    )

    expect(first.consent.emailedAt).toBeInstanceOf(Date)
    expect(repeated.consent.emailedAt).toBeNull()
    expect(repeated.contact).toMatchObject({ status: "pending", firstName: "Ada" })
    expect(await countConsents(workspaceId)).toBe(2)
  })

  test("mails an address three times a week at most, whatever the topics", async () => {
    const { fixture, workspaceId, newsletter, weeklyReport, request } = await createFixture()
    await using _ = fixture
    const topicSets = [[newsletter], [weeklyReport], [newsletter, weeklyReport], [newsletter]]
    const emailed: (Date | null)[] = []

    // A bot that switches topics and waits out the hourly limit each time.
    for (const topics of topicSets) {
      const { consent } = await getPendingRequest(request(EMAIL, topics))
      emailed.push(consent.emailedAt)
      await db
        .update(consentTable)
        .set({ emailedAt: new Date(Date.now() - 2 * HOUR_MS * emailed.length) })
        .where(and(eq(consentTable.workspaceId, workspaceId), isNotNull(consentTable.emailedAt)))
    }

    expect(emailed.map(date => date !== null)).toEqual([true, true, true, false])
  })

  test("counts the limit by address, so a deleted and recreated contact gets no more mail", async () => {
    const { fixture, request } = await createFixture()
    await using _ = fixture
    const first = await getPendingRequest(request())
    await db.delete(contacts).where(eq(contacts.id, first.contact.id))

    const second = await getPendingRequest(request())

    expect(second.contact.id).not.toBe(first.contact.id)
    expect(second.consent.emailedAt).toBeNull()
  })

  test("mails again after the hour, and after a confirmation", async () => {
    const { fixture, request } = await createFixture()
    await using _ = fixture
    const first = await getPendingRequest(request())
    await db
      .update(consentTable)
      .set({ emailedAt: new Date(Date.now() - 2 * HOUR_MS) })
      .where(eq(consentTable.id, first.consent.id))
    const afterHour = await getPendingRequest(request())
    await db
      .update(consentTable)
      .set({ confirmedAt: new Date() })
      .where(eq(consentTable.id, afterHour.consent.id))

    const afterConfirmation = await getPendingRequest(request(EMAIL, []))

    expect(afterHour.consent.emailedAt).toBeInstanceOf(Date)
    expect(afterConfirmation.consent.emailedAt).toBeInstanceOf(Date)
  })

  test("keeps an active contact active when it asks for a topic it lacks", async () => {
    const { fixture, workspaceId, request } = await createFixture()
    await using _ = fixture
    await db.insert(contacts).values({ workspaceId, email: EMAIL })

    const { contact } = await getPendingRequest(request())

    expect(contact.status).toBe("active")
  })

  test("leaves an unsubscribed, complained or bounced contact as it is until it confirms", async () => {
    const { fixture, workspaceId, request } = await createFixture()
    await using _ = fixture

    for (const status of ["unsubscribed", "complained", "bounced"] as const) {
      const email = `${status}@example.com`
      await db.insert(contacts).values({ workspaceId, email, status })

      const { contact } = await getPendingRequest(request(email))

      expect(contact.status).toBe(status)
    }
  })

  test("treats two requests for one new address at once as one contact", async () => {
    const { fixture, workspaceId, request } = await createFixture()
    await using _ = fixture

    const results = await Promise.all([request(), request()])

    expect(results.map(result => result.result)).toEqual([
      "pending_confirmation",
      "pending_confirmation",
    ])
    expect(await db.$count(contacts, eq(contacts.workspaceId, workspaceId))).toBe(1)
    const consents = await db
      .select()
      .from(consentTable)
      .where(eq(consentTable.workspaceId, workspaceId))
    expect(consents.filter(consent => consent.emailedAt !== null)).toHaveLength(1)
  })
})

describe.skipIf(skipWithoutPostgres)("confirmConsent", () => {
  test("answers not_found for an unknown id and for another workspace's request", async () => {
    const { fixture, workspaceId, request } = await createFixture()
    await using _ = fixture
    await using other = await createTestWorkspace()
    const { consent } = await getPendingRequest(request())

    expect(
      await confirmConsent({ workspaceId, consentId: "cons_missing", isExpired: false }),
    ).toEqual({
      result: "not_found",
    })
    expect(
      await confirmConsent({
        workspaceId: other.workspace.id,
        consentId: consent.id,
        isExpired: false,
      }),
    ).toEqual({ result: "not_found" })
  })

  test("changes nothing for an address suppressed after the request", async () => {
    const { fixture, workspaceId, request } = await createFixture()
    await using _ = fixture
    const { consent, contact } = await getPendingRequest(request())
    await db.insert(suppressions).values({ workspaceId, email: EMAIL, reason: "bounce" })

    const result = await confirmConsent({ workspaceId, consentId: consent.id, isExpired: false })

    expect(result).toEqual({ result: "suppressed" })
    expect(
      requireRow(await db.select().from(contacts).where(eq(contacts.id, contact.id)).limit(1)),
    ).toMatchObject({
      status: "pending",
    })
    expect(
      requireRow(
        await db.select().from(consentTable).where(eq(consentTable.id, consent.id)).limit(1),
      ),
    ).toMatchObject({
      confirmedAt: null,
    })
    expect(await db.$count(subscriptionTable, eq(subscriptionTable.contactId, contact.id))).toBe(0)
  })

  test("answers expired for an unused link past its expiry and changes nothing", async () => {
    const { fixture, workspaceId, request } = await createFixture()
    await using _ = fixture
    const { consent, contact } = await getPendingRequest(request())

    const result = await confirmConsent({ workspaceId, consentId: consent.id, isExpired: true })

    expect(result).toEqual({ result: "expired" })
    expect(
      requireRow(await db.select().from(contacts).where(eq(contacts.id, contact.id)).limit(1)),
    ).toMatchObject({
      status: "pending",
    })
  })

  test("answers already_confirmed for a used link, even past its expiry", async () => {
    const { fixture, workspaceId, request } = await createFixture()
    await using _ = fixture
    const { consent } = await getPendingRequest(request())
    await confirmConsent({ workspaceId, consentId: consent.id, isExpired: false })

    const result = await confirmConsent({ workspaceId, consentId: consent.id, isExpired: true })

    expect(result).toEqual({ result: "already_confirmed" })
  })

  test("answers not_found once the contact is deleted", async () => {
    const { fixture, workspaceId, request } = await createFixture()
    await using _ = fixture
    const { consent, contact } = await getPendingRequest(request())
    await db.delete(contacts).where(eq(contacts.id, contact.id))

    expect(await confirmConsent({ workspaceId, consentId: consent.id, isExpired: false })).toEqual({
      result: "not_found",
    })
  })

  test("activates the contact, subscribes it and works only once", async () => {
    const { fixture, workspaceId, newsletter, weeklyReport, request } = await createFixture()
    await using _ = fixture
    const { consent, contact } = await getPendingRequest(request(EMAIL, [newsletter, weeklyReport]))

    const first = await confirmConsent({ workspaceId, consentId: consent.id, isExpired: false })
    const second = await confirmConsent({ workspaceId, consentId: consent.id, isExpired: false })

    expect(first).toMatchObject({
      result: "confirmed",
      contact: { id: contact.id, status: "active" },
      topicKeys: ["newsletter", "weekly-report"],
    })
    expect(second).toEqual({ result: "already_confirmed" })
    const subscriptions = await db
      .select({
        topicId: subscriptionTable.topicId,
        status: subscriptionTable.status,
        source: subscriptionTable.source,
      })
      .from(subscriptionTable)
      .where(eq(subscriptionTable.contactId, contact.id))
    expect(subscriptions).toHaveLength(2)
    expect(subscriptions).toEqual(
      expect.arrayContaining(
        [newsletter, weeklyReport].map(topic => ({
          topicId: topic.id,
          status: "subscribed",
          source: "confirmation",
        })),
      ),
    )
    const stored = requireRow(
      await db.select().from(consentTable).where(eq(consentTable.id, consent.id)).limit(1),
    )
    expect(stored.confirmedAt).toBeInstanceOf(Date)
  })

  test("confirms once when the link is opened twice at the same moment", async () => {
    const { fixture, workspaceId, request } = await createFixture()
    await using _ = fixture
    const { consent } = await getPendingRequest(request())

    const results = await Promise.all([
      confirmConsent({ workspaceId, consentId: consent.id, isExpired: false }),
      confirmConsent({ workspaceId, consentId: consent.id, isExpired: false }),
    ])

    expect(results.map(result => result.result).toSorted()).toEqual([
      "already_confirmed",
      "confirmed",
    ])
  })

  test("lets a contact who unsubscribed opt in again by confirming", async () => {
    const { fixture, workspaceId, newsletter, request } = await createFixture()
    await using _ = fixture
    const stored = requireRow(
      await db
        .insert(contacts)
        .values({ workspaceId, email: EMAIL, status: "unsubscribed" })
        .returning(),
    )
    await db.insert(subscriptionTable).values({
      workspaceId,
      contactId: stored.id,
      topicId: newsletter.id,
      status: "unsubscribed",
      source: "api",
    })
    const { consent } = await getPendingRequest(request())

    const result = await confirmConsent({ workspaceId, consentId: consent.id, isExpired: false })

    expect(result).toMatchObject({ result: "confirmed", contact: { status: "active" } })
    expect(
      requireRow(
        await db
          .select()
          .from(subscriptionTable)
          .where(
            and(
              eq(subscriptionTable.contactId, stored.id),
              eq(subscriptionTable.topicId, newsletter.id),
            ),
          )
          .limit(1),
      ),
    ).toMatchObject({ status: "subscribed", source: "confirmation" })
  })

  test("keeps every other topic off for a contact that had opted out of everything", async () => {
    const { fixture, workspaceId, newsletter, weeklyReport, request } = await createFixture()
    await using _ = fixture
    const stored = requireRow(
      await db
        .insert(contacts)
        .values({ workspaceId, email: EMAIL, status: "complained" })
        .returning(),
    )
    const { consent } = await getPendingRequest(request())

    await confirmConsent({ workspaceId, consentId: consent.id, isExpired: false })

    const rows = await db
      .select({ topicId: subscriptionTable.topicId, status: subscriptionTable.status })
      .from(subscriptionTable)
      .where(eq(subscriptionTable.contactId, stored.id))
    expect(rows).toHaveLength(2)
    expect(rows).toEqual(
      expect.arrayContaining([
        { topicId: newsletter.id, status: "subscribed" },
        { topicId: weeklyReport.id, status: "unsubscribed" },
      ]),
    )
  })

  test("leaves the other topics as they are for a contact that had not opted out", async () => {
    const { fixture, workspaceId, request } = await createFixture()
    await using _ = fixture
    const { consent, contact } = await getPendingRequest(request())

    await confirmConsent({ workspaceId, consentId: consent.id, isExpired: false })

    expect(await db.$count(subscriptionTable, eq(subscriptionTable.contactId, contact.id))).toBe(1)
  })

  test("answers not_found when the contact's address changed after the request", async () => {
    const { fixture, workspaceId, request } = await createFixture()
    await using _ = fixture
    const { consent, contact } = await getPendingRequest(request())
    await db.update(contacts).set({ email: "other@example.com" }).where(eq(contacts.id, contact.id))

    expect(await confirmConsent({ workspaceId, consentId: consent.id, isExpired: false })).toEqual({
      result: "not_found",
    })
  })

  test("skips a topic deleted after the request", async () => {
    const { fixture, workspaceId, newsletter, weeklyReport, request } = await createFixture()
    await using _ = fixture
    const { consent } = await getPendingRequest(request(EMAIL, [newsletter, weeklyReport]))
    await deleteTopic({ workspaceId, id: weeklyReport.id })

    const result = await confirmConsent({ workspaceId, consentId: consent.id, isExpired: false })

    expect(result).toMatchObject({ result: "confirmed", topicKeys: ["newsletter"] })
  })
})

describe.skipIf(skipWithoutPostgres)("deleteUnconfirmedContacts", () => {
  test("deletes pending contacts past the cutoff and keeps their consent rows", async () => {
    const { fixture, workspaceId, request } = await createFixture()
    await using _ = fixture
    const cutoff = new Date()
    const before = new Date(cutoff.getTime() - DAY_MS)

    const stale = await getPendingRequest(request("stale@example.com"))
    await db.update(contacts).set({ createdAt: before }).where(eq(contacts.id, stale.contact.id))
    await db
      .update(consentTable)
      .set({ requestedAt: before, emailedAt: before })
      .where(eq(consentTable.id, stale.consent.id))
    // Asked again within the window but over the limit: no new link, so nothing to keep alive for.
    await db.insert(consentTable).values({
      workspaceId,
      contactId: stale.contact.id,
      email: stale.contact.email,
      method: "double_opt_in",
      topicKeys: ["newsletter"],
    })

    // Created long ago, but mailed again within the window: its new link must keep working.
    const asked = await getPendingRequest(request("asked-again@example.com"))
    await db.update(contacts).set({ createdAt: before }).where(eq(contacts.id, asked.contact.id))

    const fresh = await getPendingRequest(request("fresh@example.com"))
    const active = requireRow(
      await db
        .insert(contacts)
        .values({ workspaceId, email: "active@example.com", createdAt: before })
        .returning(),
    )
    // Pending without any request, so not the cleanup's to delete.
    const unrequested = requireRow(
      await db
        .insert(contacts)
        .values({
          workspaceId,
          email: "unrequested@example.com",
          status: "pending",
          createdAt: before,
        })
        .returning(),
    )

    await deleteUnconfirmedContacts(cutoff)

    const remaining = await db
      .select({ id: contacts.id })
      .from(contacts)
      .where(eq(contacts.workspaceId, workspaceId))
    expect(remaining.map(contact => contact.id).toSorted()).toEqual(
      [asked.contact.id, fresh.contact.id, active.id, unrequested.id].toSorted(),
    )
    expect(
      requireRow(
        await db.select().from(consentTable).where(eq(consentTable.id, stale.consent.id)).limit(1),
      ),
    ).toMatchObject({
      workspaceId,
      contactId: null,
      email: "stale@example.com",
      topicKeys: ["newsletter"],
    })
  })

  test("keeps a contact a request is mailing at the moment the cleanup reaches it", async () => {
    const { fixture, workspaceId, request } = await createFixture()
    await using _ = fixture
    const cutoff = new Date()
    const before = new Date(cutoff.getTime() - DAY_MS)
    const { contact, consent } = await getPendingRequest(request())
    await db.update(contacts).set({ createdAt: before }).where(eq(contacts.id, contact.id))
    await db
      .update(consentTable)
      .set({ requestedAt: before, emailedAt: before })
      .where(eq(consentTable.id, consent.id))

    // A request holds the contact's row while it stores a new, mailed consent, as `writeRequest`
    // does, and commits only after the cleanup has started.
    const { promise: held, resolve: hold } = Promise.withResolvers<void>()
    const { promise: release, resolve: releaseRequest } = Promise.withResolvers<void>()
    const writing = db.transaction(async transaction => {
      await transaction
        .select({ id: contacts.id })
        .from(contacts)
        .where(eq(contacts.id, contact.id))
        .for("update")
      await transaction.insert(consentTable).values({
        workspaceId,
        contactId: contact.id,
        email: contact.email,
        method: "double_opt_in",
        topicKeys: ["newsletter"],
        emailedAt: new Date(),
      })
      hold()
      await release
    })
    await held
    const deleting = deleteUnconfirmedContacts(cutoff)
    await Bun.sleep(200)
    releaseRequest()
    await Promise.all([writing, deleting])

    expect(await db.$count(contacts, eq(contacts.id, contact.id))).toBe(1)
  })
})
