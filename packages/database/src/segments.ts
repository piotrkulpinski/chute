import {
  type ResolvedSegmentCondition,
  type ResolvedSegmentGroup,
  resolveSegmentFilter,
  type SegmentFilter,
  type SegmentIssue,
  type SegmentSort,
} from "@chute/core/segments"
import { OPTED_OUT_CONTACT_STATUSES } from "@chute/core/topics"
import { listContactProperties } from "./contact-properties"
import { getPropertyConditionSql } from "./contacts"
import { Prisma } from "./generated/client/client"
import type { SegmentSortDirection, SegmentSortField } from "./generated/client/enums"
import { db, type WorkspaceRecordKey } from "./index"
import { listTopics } from "./topics"

/**
 * The queries for segments: the saved rows, and the SQL a resolved tree compiles to. Every value
 * a tree carries reaches Postgres as a bound parameter. The only SQL the compiler writes itself
 * is its fixed operators and column names.
 */

/** What a write sets on a segment. A field left out stays as it is, and a null clears it. */
interface SegmentFields {
  name?: string
  description?: string | null
  filter?: SegmentFilter
  sort?: SegmentSort | null
  limit?: number | null
}

interface CreateSegmentOptions extends SegmentFields {
  workspaceId: string
  name: string
  filter: SegmentFilter
}

/** What a count or a resolve runs: a checked tree, with the order and the limit to apply. */
export interface SegmentQuery {
  workspaceId: string
  filter: ResolvedSegmentGroup
  sort?: SegmentSort | null
  limit?: number | null
}

const SEGMENT_SELECT = {
  id: true,
  name: true,
  description: true,
  filter: true,
  sortField: true,
  sortDirection: true,
  limit: true,
  createdAt: true,
  updatedAt: true,
  workspaceId: true,
} as const

type StoredSegment = Prisma.SegmentGetPayload<{ select: typeof SEGMENT_SELECT }>

/**
 * A stored tree as a `SegmentFilter`. Every write checked it, so this reads its shape only and
 * throws on a row edited by hand, which must never count as "every contact".
 */
function readSegmentFilter(value: Prisma.JsonValue): SegmentFilter {
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value) ||
    (value.match !== "all" && value.match !== "any") ||
    !Array.isArray(value.conditions)
  ) {
    throw new Error("A stored segment filter is not a segment tree.")
  }

  return value as unknown as SegmentFilter
}

function toSegment({ filter, sortField, sortDirection, ...segment }: StoredSegment) {
  const sort: SegmentSort | null =
    sortField === null ? null : { field: sortField, direction: sortDirection ?? "desc" }

  return { ...segment, filter: readSegmentFilter(filter), sort }
}

/** The columns a write sets, from the fields it was given. */
function getSegmentData({ name, description, filter, sort, limit }: SegmentFields) {
  return {
    name,
    description,
    filter: filter === undefined ? undefined : (filter as unknown as Prisma.InputJsonObject),
    sortField: sort === undefined ? undefined : (sort?.field ?? null),
    sortDirection: sort === undefined ? undefined : (sort?.direction ?? null),
    limit,
  }
}

/** The workspace's segments, by name. */
export async function listSegments(workspaceId: string) {
  const rows = await db.segment.findMany({
    where: { workspaceId },
    select: SEGMENT_SELECT,
    orderBy: [{ name: "asc" }],
  })

  return rows.map(toSegment)
}

/** A segment of the workspace, or undefined. */
export async function findSegment({ workspaceId, id }: WorkspaceRecordKey) {
  const row = await db.segment.findFirst({ where: { id, workspaceId }, select: SEGMENT_SELECT })
  return row ? toSegment(row) : undefined
}

/**
 * Stores a segment. The caller checks the tree first. Throws a unique violation when the
 * workspace already has a segment of that name.
 */
export async function createSegment({ workspaceId, ...fields }: CreateSegmentOptions) {
  const row = await db.segment.create({
    data: {
      ...getSegmentData(fields),
      workspaceId,
      name: fields.name,
      filter: fields.filter as unknown as Prisma.InputJsonObject,
    },
    select: SEGMENT_SELECT,
  })

  return toSegment(row)
}

/**
 * Changes a segment. The caller checks a new tree first. Undefined when the segment is gone.
 * Throws a unique violation when another segment of the workspace has the new name.
 */
export async function updateSegment({
  workspaceId,
  id,
  ...fields
}: WorkspaceRecordKey & SegmentFields) {
  const { count } = await db.segment.updateMany({
    where: { id, workspaceId },
    data: getSegmentData(fields),
  })
  if (count === 0) return

  return await findSegment({ workspaceId, id })
}

/** Deletes a segment of the workspace. Undefined when it is gone. */
export async function deleteSegment(key: WorkspaceRecordKey) {
  const segment = await findSegment(key)
  if (!segment) return

  const { count } = await db.segment.deleteMany({ where: { id: segment.id } })
  return count > 0 ? segment : undefined
}

/**
 * Checks a tree against the workspace's property schema and topics as they are now, for a write,
 * a count or a resolve.
 */
export async function resolveWorkspaceSegmentFilter(
  workspaceId: string,
  filter: SegmentFilter,
  now?: Date,
) {
  const [definitions, topics] = await Promise.all([
    listContactProperties(workspaceId),
    listTopics(workspaceId),
  ])

  return resolveSegmentFilter(filter, { definitions, topics, now })
}

/**
 * A saved segment ready to count or resolve: its tree checked against the workspace as it is
 * now, with its sort and limit. Answers the issues when a property or a topic it names is gone
 * since, and undefined when the segment is.
 */
export async function findSegmentQuery(
  key: WorkspaceRecordKey,
  now?: Date,
): Promise<{ query: SegmentQuery } | { issues: SegmentIssue[] } | undefined> {
  const segment = await findSegment(key)
  if (!segment) return

  const result = await resolveWorkspaceSegmentFilter(key.workspaceId, segment.filter, now)
  if (!("filter" in result)) return { issues: result.issues }

  return {
    query: {
      workspaceId: key.workspaceId,
      filter: result.filter,
      sort: segment.sort,
      limit: segment.limit,
    },
  }
}

/**
 * When the contact signed up: its first confirmed consent, or its creation when it has none. A
 * list copied from another tool keeps each address's signup time on its consent, while the
 * contact rows were all created on the day of the copy.
 */
const SIGNED_UP_AT_SQL = Prisma.sql`COALESCE((
  SELECT min("Consent"."confirmedAt") FROM "Consent" WHERE "Consent"."contactId" = "Contact"."id"
), "Contact"."createdAt")`

const DATE_FIELD_SQL: Record<SegmentSortField, Prisma.Sql> = {
  signedUpAt: SIGNED_UP_AT_SQL,
  lastClickedAt: Prisma.sql`"Contact"."lastClickedAt"`,
}

const COMPARISON_SQL = {
  eq: Prisma.sql`=`,
  gt: Prisma.sql`>`,
  gte: Prisma.sql`>=`,
  lt: Prisma.sql`<`,
  lte: Prisma.sql`<=`,
} as const

const DIRECTION_SQL: Record<SegmentSortDirection, Prisma.Sql> = {
  asc: Prisma.sql`ASC`,
  desc: Prisma.sql`DESC`,
}

/**
 * Whether the contact counts as subscribed to the topic, by `isSubscribed` in
 * `@chute/core/topics`: never after it opted out of everything, otherwise by its row, and by the
 * topic's default without one.
 */
function getSubscribedSql(topicId: string, defaultSubscribed: boolean) {
  return Prisma.sql`("Contact"."status"::text <> ALL(${[...OPTED_OUT_CONTACT_STATUSES]}) AND COALESCE((
    SELECT "Subscription"."status"::text = 'subscribed' FROM "Subscription"
    WHERE "Subscription"."contactId" = "Contact"."id" AND "Subscription"."topicId" = ${topicId}
  ), ${defaultSubscribed}))`
}

function getSegmentConditionSql(condition: ResolvedSegmentCondition): Prisma.Sql {
  switch (condition.field) {
    case "property":
      return getPropertyConditionSql(condition.condition)
    case "topic": {
      const subscribed = getSubscribedSql(condition.topicId, condition.defaultSubscribed)
      return condition.subscribed ? subscribed : Prisma.sql`NOT ${subscribed}`
    }
    case "status": {
      const matches = Prisma.sql`"Contact"."status"::text = ANY(${condition.statuses})`
      return condition.negate ? Prisma.sql`NOT ${matches}` : matches
    }
    case "signedUpAt":
    case "lastClickedAt": {
      const column = DATE_FIELD_SQL[condition.field]
      if (condition.operator === "exists") return Prisma.sql`${column} IS NOT NULL`
      if (condition.operator === "notExists") return Prisma.sql`${column} IS NULL`

      const value = new Date(condition.value ?? Number.NaN)
      if (condition.operator === "eq" && condition.until !== undefined) {
        return Prisma.sql`(${column} >= ${value} AND ${column} < ${new Date(condition.until)})`
      }
      return Prisma.sql`${column} ${COMPARISON_SQL[condition.operator]} ${value}`
    }
  }
}

function isResolvedGroup(
  item: ResolvedSegmentCondition | ResolvedSegmentGroup,
): item is ResolvedSegmentGroup {
  return "match" in item
}

/**
 * A group as one SQL condition. An empty group that matches all holds for every contact, and an
 * empty group that matches any holds for none, as in logic.
 */
function getGroupSql({ match, conditions }: ResolvedSegmentGroup): Prisma.Sql {
  if (conditions.length === 0) return match === "all" ? Prisma.sql`TRUE` : Prisma.sql`FALSE`

  const parts = conditions.map(item =>
    isResolvedGroup(item) ? getGroupSql(item) : getSegmentConditionSql(item),
  )
  return Prisma.sql`(${Prisma.join(parts, match === "all" ? " AND " : " OR ")})`
}

/** The `WHERE` of a segment's query: its workspace and its tree. */
function getSegmentWhereSql({ workspaceId, filter }: SegmentQuery) {
  return Prisma.sql`"Contact"."workspaceId" = ${workspaceId} AND ${getGroupSql(filter)}`
}

/** The order a segment without a sort keeps: newest signups first, as a warm-up wants. */
const DEFAULT_SORT: SegmentSort = { field: "signedUpAt", direction: "desc" }

/**
 * The `ORDER BY` of a segment's query. A contact without the date sorts last either way, and the
 * id breaks ties, so a limit always keeps the same contacts.
 */
export function getSegmentOrderSql(sort: SegmentSort | null | undefined) {
  const { field, direction: order } = sort ?? DEFAULT_SORT
  const direction = DIRECTION_SQL[order]
  return Prisma.sql`${DATE_FIELD_SQL[field]} ${direction} NULLS LAST, "Contact"."id" ${direction}`
}

/**
 * How many contacts a segment holds: every match, and how many it keeps after its limit. The
 * limit keeps the first contacts in the segment's order, so the kept count is the smaller one.
 */
export async function countSegmentContacts(query: SegmentQuery) {
  const [row] = await db.$queryRaw<{ count: bigint }[]>`
    SELECT count(*) AS count FROM "Contact" WHERE ${getSegmentWhereSql(query)}`
  const matched = Number(row?.count ?? 0)

  const limit = query.limit ?? undefined

  return { matched, count: limit === undefined ? matched : Math.min(matched, limit) }
}

/**
 * The ids of a segment's contacts, in its order and up to its limit. A broadcast freezes its
 * recipients from this list. The segment decides who matches, not who may be mailed: the sender
 * still checks suppressions and the topic for each contact.
 */
export async function listSegmentContactIds(query: SegmentQuery) {
  const limit = query.limit ? Prisma.sql`LIMIT ${query.limit}` : Prisma.empty
  const rows = await db.$queryRaw<{ id: string }[]>`
    SELECT "Contact"."id" FROM "Contact" WHERE ${getSegmentWhereSql(query)}
    ORDER BY ${getSegmentOrderSql(query.sort)} ${limit}`

  return rows.map(row => row.id)
}
