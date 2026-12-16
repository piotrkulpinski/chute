import { describe, expect, test } from "bun:test"
import type { SegmentCondition, SegmentFilter, SegmentSort } from "@chute/core/segments"
import { DAY_MS } from "@underpin/utils"
import { and, desc, eq, like } from "drizzle-orm"
import { createContactProperty, deleteContactProperty } from "./contact-properties"
import type { ContactStatus } from "./enums"
import { db, requireRow } from "./index"
import {
  consents as consentTable,
  contactProperties,
  contacts as contactTable,
  subscriptions,
  topics,
} from "./schema"
import {
  countSegmentContacts,
  createSegment,
  deleteSegment,
  findSegment,
  findSegmentQuery,
  listSegmentContactIds,
  listSegments,
  resolveWorkspaceSegmentFilter,
  updateSegment,
} from "./segments"
import { skipWithoutPostgres } from "./test-postgres"
import { createTestWorkspace, expectUniqueViolation } from "./test-workspace"
import { createTopic, deleteTopic } from "./topics"

const NOW = new Date("2026-12-07T12:00:00Z")

/** The moment a number of days before `NOW`, as an ISO string. */
function daysAgo(days: number) {
  return new Date(NOW.getTime() - days * DAY_MS).toISOString()
}

interface ContactSeed {
  name: string
  status?: ContactStatus
  properties?: Record<string, string | number | boolean>
  createdAt?: string
  lastClickedAt?: string
  /** When the contact's consent was confirmed, as a copy from another tool stores it. */
  confirmedAt?: string
  /** More consents, each confirmed at a time or still waiting for its link (null). */
  consents?: (string | null)[]
  newsletter?: "subscribed" | "unsubscribed"
  updates?: "subscribed" | "unsubscribed"
}

/**
 * A workspace with a property of each type, an opt-in newsletter, a default-on notification
 * topic and a set of contacts named by their local part.
 */
async function createSegmentWorkspace(contacts: ContactSeed[]) {
  return await createTestWorkspace(async fixture => {
    const workspaceId = fixture.workspace.id

    const properties = [
      { name: "verification", type: "enum", options: ["ok", "catch_all", "unknown"] },
      { name: "seats", type: "number", options: [] },
      { name: "company", type: "string", options: [] },
      { name: "is_trial", type: "boolean", options: [] },
      { name: "renews_on", type: "date", options: [] },
    ] as const
    for (const property of properties) {
      await createContactProperty({
        workspaceId,
        name: property.name,
        type: property.type,
        label: property.name,
        options: [...property.options],
      })
    }

    const newsletter = await createTopic({
      workspaceId,
      key: "newsletter",
      name: "Newsletter",
      kind: "marketing",
      defaultSubscribed: false,
    })
    const updates = await createTopic({
      workspaceId,
      key: "updates",
      name: "Updates",
      kind: "notification",
      defaultSubscribed: true,
    })

    const ids = new Map<string, string>()
    for (const seed of contacts) {
      const email = `${seed.name}@example.com`
      const contact = requireRow(
        await db
          .insert(contactTable)
          .values({
            workspaceId,
            email,
            status: seed.status ?? "active",
            properties: seed.properties ?? {},
            createdAt: seed.createdAt ? new Date(seed.createdAt) : NOW,
            lastClickedAt: seed.lastClickedAt ? new Date(seed.lastClickedAt) : null,
          })
          .returning(),
      )
      ids.set(contact.id, seed.name)

      const consents = [...(seed.confirmedAt ? [seed.confirmedAt] : []), ...(seed.consents ?? [])]
      for (const confirmedAt of consents) {
        await db.insert(consentTable).values({
          workspaceId,
          contactId: contact.id,
          email,
          method: confirmedAt ? "import" : "double_opt_in",
          topicKeys: ["newsletter"],
          requestedAt: confirmedAt ? new Date(confirmedAt) : NOW,
          confirmedAt: confirmedAt ? new Date(confirmedAt) : null,
        })
      }

      for (const [topic, status] of [
        [newsletter, seed.newsletter],
        [updates, seed.updates],
      ] as const) {
        if (!status) continue
        await db
          .insert(subscriptions)
          .values({ workspaceId, contactId: contact.id, topicId: topic.id, status, source: "api" })
      }
    }

    /** The names of the contacts a filter matches, in the segment's order. */
    async function match(filter: SegmentFilter, sort?: SegmentSort, limit?: number) {
      const resolved = await resolveWorkspaceSegmentFilter(workspaceId, filter, NOW)
      if (!("filter" in resolved)) throw new Error(JSON.stringify(resolved.issues))

      const contactIds = await listSegmentContactIds({
        workspaceId,
        filter: resolved.filter,
        sort,
        limit,
      })
      return contactIds.map(id => ids.get(id) ?? id)
    }

    /** The names a single condition matches, sorted, for a check that ignores order. */
    async function matchOne(condition: SegmentCondition) {
      const names = await match({ match: "all", conditions: [condition] })
      return names.toSorted((a, b) => a.localeCompare(b))
    }

    return { ...fixture, workspaceId, match, matchOne }
  })
}

describe.skipIf(skipWithoutPostgres)("segment property conditions", () => {
  const CONTACTS: ContactSeed[] = [
    {
      name: "ann",
      properties: {
        verification: "ok",
        seats: 5,
        company: "Acme",
        is_trial: true,
        renews_on: "2027-01-31T00:00:00.000Z",
      },
    },
    {
      name: "ben",
      properties: {
        verification: "catch_all",
        seats: 10,
        company: "Bolt",
        is_trial: false,
        renews_on: "2027-01-31T15:00:00.000Z",
      },
    },
    { name: "cat", properties: { seats: 20, renews_on: "2027-03-01T00:00:00.000Z" } },
    { name: "dan" },
  ]

  test("eq and neq on an enum, a number, a string and a boolean", async () => {
    await using fixture = await createSegmentWorkspace(CONTACTS)
    const { matchOne } = fixture

    expect(
      await matchOne({ field: "property", property: "verification", operator: "eq", value: "ok" }),
    ).toEqual(["ann"])
    // `neq` includes a contact without the property.
    expect(
      await matchOne({ field: "property", property: "verification", operator: "neq", value: "ok" }),
    ).toEqual(["ben", "cat", "dan"])
    expect(
      await matchOne({ field: "property", property: "seats", operator: "eq", value: 10 }),
    ).toEqual(["ben"])
    expect(
      await matchOne({ field: "property", property: "company", operator: "eq", value: "Acme" }),
    ).toEqual(["ann"])
    expect(
      await matchOne({ field: "property", property: "is_trial", operator: "eq", value: false }),
    ).toEqual(["ben"])
  })

  test("gt, gte, lt and lte on a number", async () => {
    await using fixture = await createSegmentWorkspace(CONTACTS)
    const { matchOne } = fixture

    expect(
      await matchOne({ field: "property", property: "seats", operator: "gt", value: 5 }),
    ).toEqual(["ben", "cat"])
    expect(
      await matchOne({ field: "property", property: "seats", operator: "gte", value: 10 }),
    ).toEqual(["ben", "cat"])
    expect(
      await matchOne({ field: "property", property: "seats", operator: "lt", value: 10 }),
    ).toEqual(["ann"])
    expect(
      await matchOne({ field: "property", property: "seats", operator: "lte", value: "10" }),
    ).toEqual(["ann", "ben"])
  })

  test("compares a date property by whole day", async () => {
    await using fixture = await createSegmentWorkspace(CONTACTS)
    const { matchOne } = fixture

    expect(
      await matchOne({
        field: "property",
        property: "renews_on",
        operator: "eq",
        value: "2027-01-31",
      }),
    ).toEqual(["ann", "ben"])
    expect(
      await matchOne({
        field: "property",
        property: "renews_on",
        operator: "lte",
        value: "2027-01-31",
      }),
    ).toEqual(["ann", "ben"])
    expect(
      await matchOne({
        field: "property",
        property: "renews_on",
        operator: "gt",
        value: "2027-01-31",
      }),
    ).toEqual(["cat"])
  })

  test("contains, exists and notExists", async () => {
    await using fixture = await createSegmentWorkspace(CONTACTS)
    const { matchOne } = fixture

    expect(
      await matchOne({ field: "property", property: "company", operator: "contains", value: "ol" }),
    ).toEqual(["ben"])
    expect(await matchOne({ field: "property", property: "company", operator: "exists" })).toEqual([
      "ann",
      "ben",
    ])
    expect(
      await matchOne({ field: "property", property: "company", operator: "notExists" }),
    ).toEqual(["cat", "dan"])
  })

  test("binds a value as a parameter, so SQL in it matches as text", async () => {
    await using fixture = await createSegmentWorkspace(CONTACTS)
    const { matchOne, workspaceId } = fixture

    const value = `x' OR '1'='1'; DELETE FROM "Contact"; --`
    expect(
      await matchOne({ field: "property", property: "company", operator: "eq", value }),
    ).toEqual([])
    expect(
      await matchOne({ field: "property", property: "company", operator: "contains", value }),
    ).toEqual([])
    expect(await db.$count(contactTable, eq(contactTable.workspaceId, workspaceId))).toBe(4)
  })
})

describe.skipIf(skipWithoutPostgres)("segment topic and status conditions", () => {
  test("follows the subscription rule every send follows", async () => {
    await using fixture = await createSegmentWorkspace([
      { name: "ann", newsletter: "subscribed" },
      { name: "ben", newsletter: "unsubscribed" },
      { name: "cat" },
      { name: "dan", status: "complained", newsletter: "subscribed" },
      { name: "eve", status: "unsubscribed", updates: "subscribed" },
      { name: "fay", updates: "unsubscribed" },
      { name: "gus", status: "pending" },
    ])
    const { matchOne } = fixture

    expect(await matchOne({ field: "topic", topic: "newsletter", operator: "subscribed" })).toEqual(
      ["ann"],
    )
    expect(
      await matchOne({ field: "topic", topic: "newsletter", operator: "notSubscribed" }),
    ).toEqual(["ben", "cat", "dan", "eve", "fay", "gus"])
    // A default-on topic counts a contact without a row, a pending one included.
    expect(await matchOne({ field: "topic", topic: "updates", operator: "subscribed" })).toEqual([
      "ann",
      "ben",
      "cat",
      "gus",
    ])
    expect(await matchOne({ field: "topic", topic: "updates", operator: "notSubscribed" })).toEqual(
      ["dan", "eve", "fay"],
    )
  })

  test("in and notIn on the contact's status", async () => {
    await using fixture = await createSegmentWorkspace([
      { name: "ann" },
      { name: "ben", status: "bounced" },
      { name: "cat", status: "pending" },
    ])
    const { matchOne } = fixture

    expect(
      await matchOne({ field: "status", operator: "in", values: ["active", "pending"] }),
    ).toEqual(["ann", "cat"])
    expect(await matchOne({ field: "status", operator: "notIn", values: ["active"] })).toEqual([
      "ben",
      "cat",
    ])
    expect(
      await matchOne({ field: "status", operator: "notIn", values: ["active", "pending"] }),
    ).toEqual(["ben"])
  })
})

describe.skipIf(skipWithoutPostgres)("segment date conditions", () => {
  test("reads the signup date from the first confirmed consent, or the contact's creation", async () => {
    await using fixture = await createSegmentWorkspace([
      { name: "ann", createdAt: daysAgo(1), confirmedAt: daysAgo(400) },
      { name: "ben", createdAt: daysAgo(10) },
      { name: "cat", createdAt: daysAgo(100) },
    ])
    const { matchOne } = fixture

    expect(await matchOne({ field: "signedUpAt", operator: "withinDays", value: 30 })).toEqual([
      "ben",
    ])
    expect(await matchOne({ field: "signedUpAt", operator: "olderThanDays", value: 30 })).toEqual([
      "ann",
      "cat",
    ])
    expect(
      await matchOne({ field: "signedUpAt", operator: "eq", value: daysAgo(400).slice(0, 10) }),
    ).toEqual(["ann"])
    expect(await matchOne({ field: "signedUpAt", operator: "lt", value: daysAgo(50) })).toEqual([
      "ann",
      "cat",
    ])
  })

  test("takes the earliest confirmed consent and skips one still waiting for its link", async () => {
    await using fixture = await createSegmentWorkspace([
      { name: "ann", createdAt: daysAgo(1), consents: [daysAgo(10), daysAgo(400)] },
      { name: "ben", createdAt: daysAgo(5), consents: [null] },
      { name: "cat", createdAt: daysAgo(200), consents: [null, daysAgo(20)] },
    ])
    const { match, matchOne } = fixture

    expect(await matchOne({ field: "signedUpAt", operator: "withinDays", value: 30 })).toEqual([
      "ben",
      "cat",
    ])
    expect(
      await match({ match: "all", conditions: [] }, { field: "signedUpAt", direction: "desc" }),
    ).toEqual(["ben", "cat", "ann"])
  })

  test("compares a date-time on a date field exactly, and a calendar date by whole day", async () => {
    await using fixture = await createSegmentWorkspace([
      { name: "ann", lastClickedAt: "2026-12-03T09:00:00.000Z" },
      { name: "ben", lastClickedAt: "2026-12-03T18:00:00.000Z" },
      { name: "cat", lastClickedAt: "2026-12-04T00:00:00.000Z" },
    ])
    const { matchOne } = fixture

    expect(
      await matchOne({ field: "lastClickedAt", operator: "gt", value: "2026-12-03T09:00:00Z" }),
    ).toEqual(["ben", "cat"])
    expect(
      await matchOne({ field: "lastClickedAt", operator: "eq", value: "2026-12-03T18:00:00Z" }),
    ).toEqual(["ben"])
    expect(await matchOne({ field: "lastClickedAt", operator: "gt", value: "2026-12-03" })).toEqual(
      ["cat"],
    )
    expect(
      await matchOne({ field: "lastClickedAt", operator: "lte", value: "2026-12-03" }),
    ).toEqual(["ann", "ben"])
  })

  test("filters by the last click, and by whether the contact clicked at all", async () => {
    await using fixture = await createSegmentWorkspace([
      { name: "ann", lastClickedAt: daysAgo(2) },
      { name: "ben", lastClickedAt: daysAgo(200) },
      { name: "cat" },
    ])
    const { matchOne } = fixture

    expect(await matchOne({ field: "lastClickedAt", operator: "exists" })).toEqual(["ann", "ben"])
    expect(await matchOne({ field: "lastClickedAt", operator: "notExists" })).toEqual(["cat"])
    expect(await matchOne({ field: "lastClickedAt", operator: "withinDays", value: 90 })).toEqual([
      "ann",
    ])
    expect(
      await matchOne({ field: "lastClickedAt", operator: "gte", value: daysAgo(300) }),
    ).toEqual(["ann", "ben"])
  })
})

describe.skipIf(skipWithoutPostgres)("segment groups, order and limit", () => {
  test("nests an any group inside an all group", async () => {
    await using fixture = await createSegmentWorkspace([
      { name: "ann", properties: { verification: "ok", seats: 5 } },
      { name: "ben", properties: { verification: "ok", seats: 50 } },
      { name: "cat", properties: { verification: "unknown", seats: 50 } },
      { name: "dan", properties: { verification: "ok" }, lastClickedAt: NOW.toISOString() },
    ])

    const names = await fixture.match({
      match: "all",
      conditions: [
        { field: "property", property: "verification", operator: "eq", value: "ok" },
        {
          match: "any",
          conditions: [
            { field: "property", property: "seats", operator: "gte", value: 10 },
            { field: "lastClickedAt", operator: "exists" },
          ],
        },
      ],
    })

    expect(names.toSorted((a, b) => a.localeCompare(b))).toEqual(["ben", "dan"])
  })

  test("an empty all matches everyone and an empty any matches nobody", async () => {
    await using fixture = await createSegmentWorkspace([{ name: "ann" }, { name: "ben" }])

    expect(await fixture.match({ match: "all", conditions: [] })).toHaveLength(2)
    expect(await fixture.match({ match: "any", conditions: [] })).toEqual([])
    expect(
      await fixture.match({
        match: "all",
        conditions: [
          { field: "status", operator: "in", values: ["active"] },
          { match: "any", conditions: [] },
        ],
      }),
    ).toEqual([])
  })

  test("picks a warm-up cohort: verified, active, subscribed, newest signups first, limited", async () => {
    await using fixture = await createSegmentWorkspace([
      // Copied from another tool on one day, each keeping its signup time on the consent.
      {
        name: "old",
        createdAt: daysAgo(1),
        confirmedAt: daysAgo(300),
        properties: { verification: "ok" },
        newsletter: "subscribed",
      },
      {
        name: "mid",
        createdAt: daysAgo(1),
        confirmedAt: daysAgo(200),
        properties: { verification: "ok" },
        newsletter: "subscribed",
      },
      {
        name: "new",
        createdAt: daysAgo(1),
        confirmedAt: daysAgo(100),
        properties: { verification: "ok" },
        newsletter: "subscribed",
      },
      {
        name: "newest",
        createdAt: daysAgo(5),
        properties: { verification: "ok" },
        newsletter: "subscribed",
      },
      {
        name: "risky",
        createdAt: daysAgo(1),
        properties: { verification: "catch_all" },
        newsletter: "subscribed",
      },
      {
        name: "left",
        createdAt: daysAgo(1),
        properties: { verification: "ok" },
        newsletter: "unsubscribed",
      },
      {
        name: "bounced",
        status: "bounced",
        createdAt: daysAgo(1),
        properties: { verification: "ok" },
        newsletter: "subscribed",
      },
    ])
    const { match, workspaceId } = fixture

    const filter: SegmentFilter = {
      match: "all",
      conditions: [
        { field: "property", property: "verification", operator: "eq", value: "ok" },
        { field: "status", operator: "in", values: ["active"] },
        { field: "topic", topic: "newsletter", operator: "subscribed" },
      ],
    }
    const sort: SegmentSort = { field: "signedUpAt", direction: "desc" }

    expect(await match(filter, sort, 3)).toEqual(["newest", "new", "mid"])
    expect(await match(filter, { field: "signedUpAt", direction: "asc" }, 2)).toEqual([
      "old",
      "mid",
    ])

    const resolved = await resolveWorkspaceSegmentFilter(workspaceId, filter, NOW)
    if (!("filter" in resolved)) throw new Error("The warm-up filter must resolve.")
    expect(
      await countSegmentContacts({ workspaceId, filter: resolved.filter, sort, limit: 3 }),
    ).toEqual({ matched: 4, count: 3 })
    expect(await countSegmentContacts({ workspaceId, filter: resolved.filter })).toEqual({
      matched: 4,
      count: 4,
    })
  })

  test("keeps the newest signups first without a sort, and breaks a tie by id", async () => {
    await using fixture = await createSegmentWorkspace([
      { name: "copied", createdAt: daysAgo(0), confirmedAt: daysAgo(300) },
      { name: "twin1", createdAt: daysAgo(5) },
      { name: "twin2", createdAt: daysAgo(5) },
      { name: "fresh", createdAt: daysAgo(1) },
    ])
    const all: SegmentFilter = { match: "all", conditions: [] }

    const names = await fixture.match(all)
    expect(names[0]).toBe("fresh")
    expect(names.at(-1)).toBe("copied")
    // The twins signed up at the same moment: the larger id comes first, on every run.
    const twins = await db
      .select()
      .from(contactTable)
      .where(
        and(eq(contactTable.workspaceId, fixture.workspaceId), like(contactTable.email, "twin%")),
      )
      .orderBy(desc(contactTable.id))
    expect(names.slice(1, 3)).toEqual(
      twins.map(contact => contact.email.replace("@example.com", "")),
    )
    expect(await fixture.match(all, undefined, 2)).toEqual(names.slice(0, 2))
  })

  test("sorts contacts without a last click last, either way", async () => {
    await using fixture = await createSegmentWorkspace([
      { name: "never" },
      { name: "recent", lastClickedAt: daysAgo(1) },
      { name: "earlier", lastClickedAt: daysAgo(10) },
    ])
    const all: SegmentFilter = { match: "all", conditions: [] }

    expect(await fixture.match(all, { field: "lastClickedAt", direction: "desc" })).toEqual([
      "recent",
      "earlier",
      "never",
    ])
    expect(await fixture.match(all, { field: "lastClickedAt", direction: "asc" })).toEqual([
      "earlier",
      "recent",
      "never",
    ])
  })
})

describe.skipIf(skipWithoutPostgres)("resolveWorkspaceSegmentFilter", () => {
  test("refuses a property, a topic or a value the workspace does not take, with its path", async () => {
    await using fixture = await createSegmentWorkspace([])

    const result = await resolveWorkspaceSegmentFilter(fixture.workspaceId, {
      match: "all",
      conditions: [
        { field: "property", property: "plan", operator: "eq", value: "pro" },
        {
          match: "any",
          conditions: [
            { field: "topic", topic: "digest", operator: "subscribed" },
            { field: "property", property: "seats", operator: "contains", value: "1" },
          ],
        },
        { field: "signedUpAt", operator: "exists" },
      ],
    })

    expect(result.issues.map(issue => issue.path)).toEqual([[0], [1, 0], [1, 1], [2]])
  })

  test("refuses a tree whose property or topic was deleted since it was saved", async () => {
    await using fixture = await createSegmentWorkspace([])
    const { workspaceId } = fixture
    const topic = requireRow(
      await db
        .select()
        .from(topics)
        .where(and(eq(topics.workspaceId, workspaceId), eq(topics.key, "newsletter")))
        .limit(1),
    )
    const property = requireRow(
      await db
        .select()
        .from(contactProperties)
        .where(
          and(eq(contactProperties.workspaceId, workspaceId), eq(contactProperties.name, "seats")),
        )
        .limit(1),
    )
    await deleteTopic({ workspaceId, id: topic.id })
    await deleteContactProperty({ workspaceId, id: property.id })

    const result = await resolveWorkspaceSegmentFilter(workspaceId, {
      match: "all",
      conditions: [
        { field: "topic", topic: "newsletter", operator: "subscribed" },
        { field: "property", property: "seats", operator: "exists" },
      ],
    })

    expect(result.issues).toHaveLength(2)
  })
})

describe.skipIf(skipWithoutPostgres)("segment rows", () => {
  const FILTER: SegmentFilter = {
    match: "all",
    conditions: [{ field: "topic", topic: "newsletter", operator: "subscribed" }],
  }

  test("creates, lists, changes and deletes a segment", async () => {
    await using fixture = await createSegmentWorkspace([])
    const { workspaceId } = fixture

    const segment = await createSegment({
      workspaceId,
      name: "Readers",
      filter: FILTER,
      sort: { field: "signedUpAt", direction: "desc" },
      limit: 1000,
    })
    expect(segment).toMatchObject({
      name: "Readers",
      description: null,
      filter: FILTER,
      sort: { field: "signedUpAt", direction: "desc" },
      limit: 1000,
    })
    expect(segment.id).toStartWith("seg_")

    const updated = await updateSegment({
      workspaceId,
      id: segment.id,
      description: "Everyone on the list",
      sort: null,
      limit: null,
    })
    expect(updated).toMatchObject({ description: "Everyone on the list", sort: null, limit: null })
    expect(updated?.filter).toEqual(FILTER)

    expect((await listSegments(workspaceId)).map(row => row.id)).toEqual([segment.id])
    expect(await deleteSegment({ workspaceId, id: segment.id })).toMatchObject({ id: segment.id })
    expect(await findSegment({ workspaceId, id: segment.id })).toBeUndefined()
    expect(await updateSegment({ workspaceId, id: segment.id, name: "Gone" })).toBeUndefined()
  })

  test("answers a saved segment's query, or the issues once its topic is gone", async () => {
    await using fixture = await createSegmentWorkspace([{ name: "ann", newsletter: "subscribed" }])
    const { workspaceId } = fixture
    const segment = await createSegment({ workspaceId, name: "Readers", filter: FILTER, limit: 5 })

    const result = await findSegmentQuery({ workspaceId, id: segment.id })
    if (!result || !("query" in result)) throw new Error("The segment must resolve.")
    expect(result.query).toMatchObject({ workspaceId, sort: null, limit: 5 })
    expect(await listSegmentContactIds(result.query)).toHaveLength(1)

    const topic = requireRow(
      await db
        .select()
        .from(topics)
        .where(and(eq(topics.workspaceId, workspaceId), eq(topics.key, "newsletter")))
        .limit(1),
    )
    await deleteTopic({ workspaceId, id: topic.id })
    expect(await findSegmentQuery({ workspaceId, id: segment.id })).toMatchObject({
      issues: [{ path: [0] }],
    })
    expect(await findSegmentQuery({ workspaceId, id: "seg_missing" })).toBeUndefined()
  })

  test("keeps one segment per name in a workspace, and reaches no other workspace's", async () => {
    await using fixture = await createSegmentWorkspace([])
    await using other = await createTestWorkspace()
    const segment = await createSegment({
      workspaceId: fixture.workspaceId,
      name: "Readers",
      filter: FILTER,
    })

    await expectUniqueViolation(
      createSegment({
        workspaceId: fixture.workspaceId,
        name: "Readers",
        filter: FILTER,
      }),
    )

    const otherId = other.workspace.id
    expect(await findSegment({ workspaceId: otherId, id: segment.id })).toBeUndefined()
    expect(await deleteSegment({ workspaceId: otherId, id: segment.id })).toBeUndefined()
    expect(await updateSegment({ workspaceId: otherId, id: segment.id, name: "X" })).toBeUndefined()
  })
})
