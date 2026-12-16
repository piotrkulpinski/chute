import {
  type ResolvedSegmentCondition,
  type ResolvedSegmentGroup,
  resolveSegmentFilter,
  type SegmentFilter,
  type SegmentIssue,
  type SegmentSort,
} from "@chute/core/segments"
import { OPTED_OUT_CONTACT_STATUSES } from "@chute/core/topics"
import { and, eq, notInArray, sql, type SQL } from "drizzle-orm"
import { listContactProperties } from "./contact-properties"
import { getPropertyConditionSql } from "./contacts"
import type { SegmentSortDirection, SegmentSortField } from "./enums"
import { db, requireRow, type WorkspaceRecordKey } from "./index"
import { consents, contacts, segments, subscriptions } from "./schema"
import { matchesAnyText } from "./search"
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

type StoredSegment = typeof segments.$inferSelect

/**
 * A stored tree as a `SegmentFilter`. Every write checked it, so this reads its shape only and
 * throws on a row edited by hand, which must never count as "every contact".
 */
function readSegmentFilter(value: SegmentFilter): SegmentFilter {
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value) ||
    (value.match !== "all" && value.match !== "any") ||
    !Array.isArray(value.conditions)
  ) {
    throw new Error("A stored segment filter is not a segment tree.")
  }

  return value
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
    filter,
    sortField: sort === undefined ? undefined : (sort?.field ?? null),
    sortDirection: sort === undefined ? undefined : (sort?.direction ?? null),
    limit,
  }
}

/** The workspace's segments, by name. */
export async function listSegments(workspaceId: string) {
  const rows = await db
    .select()
    .from(segments)
    .where(eq(segments.workspaceId, workspaceId))
    .orderBy(segments.name)

  return rows.map(toSegment)
}

function buildSegmentWhere({ workspaceId, id }: WorkspaceRecordKey) {
  return and(eq(segments.workspaceId, workspaceId), eq(segments.id, id))
}

/** A segment of the workspace, or undefined. */
export async function findSegment(key: WorkspaceRecordKey) {
  const [row] = await db.select().from(segments).where(buildSegmentWhere(key))
  return row ? toSegment(row) : undefined
}

/**
 * Stores a segment. The caller checks the tree first. Throws a unique violation when the
 * workspace already has a segment of that name.
 */
export async function createSegment({ workspaceId, ...fields }: CreateSegmentOptions) {
  const row = requireRow(
    await db
      .insert(segments)
      .values({
        ...getSegmentData(fields),
        workspaceId,
        name: fields.name,
        filter: fields.filter,
      })
      .returning(),
  )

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
  const data = getSegmentData(fields)
  if (Object.values(data).every(value => value === undefined)) {
    return await findSegment({ workspaceId, id })
  }

  const [row] = await db
    .update(segments)
    .set(data)
    .where(buildSegmentWhere({ workspaceId, id }))
    .returning()
  return row ? toSegment(row) : undefined
}

/** Deletes a segment of the workspace. Undefined when it is gone. */
export async function deleteSegment(key: WorkspaceRecordKey) {
  const [row] = await db.delete(segments).where(buildSegmentWhere(key)).returning()
  return row ? toSegment(row) : undefined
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
const SIGNED_UP_AT_SQL = sql`COALESCE((
  SELECT min(${consents.confirmedAt}) FROM ${consents} WHERE ${consents.contactId} = ${contacts.id}
), ${contacts.createdAt})`

const DATE_FIELD_SQL: Record<SegmentSortField, SQL> = {
  signedUpAt: SIGNED_UP_AT_SQL,
  lastClickedAt: sql`${contacts.lastClickedAt}`,
}

const COMPARISON_SQL = {
  eq: sql`=`,
  gt: sql`>`,
  gte: sql`>=`,
  lt: sql`<`,
  lte: sql`<=`,
} as const

const DIRECTION_SQL: Record<SegmentSortDirection, SQL> = {
  asc: sql`ASC`,
  desc: sql`DESC`,
}

/**
 * Whether the contact counts as subscribed to the topic, by `isSubscribed` in
 * `@chute/core/topics`: never after it opted out of everything, otherwise by its row, and by the
 * topic's default without one.
 */
function getSubscribedSql(topicId: string, defaultSubscribed: boolean) {
  return sql`(${notInArray(contacts.status, [...OPTED_OUT_CONTACT_STATUSES])} AND COALESCE((
    SELECT ${subscriptions.status} = 'subscribed' FROM ${subscriptions}
    WHERE ${subscriptions.contactId} = ${contacts.id} AND ${subscriptions.topicId} = ${topicId}
  ), ${defaultSubscribed}))`
}

function getSegmentConditionSql(condition: ResolvedSegmentCondition): SQL {
  switch (condition.field) {
    case "property":
      return getPropertyConditionSql(condition.condition)
    case "topic": {
      const subscribed = getSubscribedSql(condition.topicId, condition.defaultSubscribed)
      return condition.subscribed ? subscribed : sql`NOT ${subscribed}`
    }
    case "status": {
      const matches = matchesAnyText(sql<string>`${contacts.status}::text`, condition.statuses)
      return condition.negate ? sql`NOT ${matches}` : matches
    }
    case "signedUpAt":
    case "lastClickedAt": {
      const column = DATE_FIELD_SQL[condition.field]
      if (condition.operator === "exists") return sql`${column} IS NOT NULL`
      if (condition.operator === "notExists") return sql`${column} IS NULL`

      const value = new Date(condition.value ?? Number.NaN)
      if (condition.operator === "eq" && condition.until !== undefined) {
        return sql`(${column} >= ${value} AND ${column} < ${new Date(condition.until)})`
      }
      return sql`${column} ${COMPARISON_SQL[condition.operator]} ${value}`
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
function getGroupSql({ match, conditions }: ResolvedSegmentGroup): SQL {
  if (conditions.length === 0) return match === "all" ? sql`TRUE` : sql`FALSE`

  const parts = conditions.map(item =>
    isResolvedGroup(item) ? getGroupSql(item) : getSegmentConditionSql(item),
  )
  return sql`(${sql.join(parts, match === "all" ? sql` AND ` : sql` OR `)})`
}

/** The `WHERE` of a segment's query: its workspace and its tree. */
function buildSegmentWhereSql({ workspaceId, filter }: SegmentQuery) {
  return and(eq(contacts.workspaceId, workspaceId), getGroupSql(filter))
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
  return sql`${DATE_FIELD_SQL[field]} ${direction} NULLS LAST, ${contacts.id} ${direction}`
}

/**
 * How many contacts a segment holds: every match, and how many it keeps after its limit. The
 * limit keeps the first contacts in the segment's order, so the kept count is the smaller one.
 */
export async function countSegmentContacts(query: SegmentQuery) {
  const matched = await db.$count(contacts, buildSegmentWhereSql(query))

  return { matched, count: Math.min(matched, query.limit ?? matched) }
}

/**
 * The ids of a segment's contacts, in its order and up to its limit. A broadcast freezes its
 * recipients from this list. The segment decides who matches, never who may be mailed. The
 * sender still checks suppressions and the topic for each contact.
 */
export async function listSegmentContactIds(query: SegmentQuery) {
  const selection = db
    .select({ id: contacts.id })
    .from(contacts)
    .where(buildSegmentWhereSql(query))
    .orderBy(getSegmentOrderSql(query.sort))
  const rows = await (query.limit ? selection.limit(query.limit) : selection)

  return rows.map(row => row.id)
}
