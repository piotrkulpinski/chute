import { DAY_MS } from "@underpin/utils"
import {
  type ContactPropertyCondition,
  type ContactPropertyDefinition,
  type ContactPropertyOperator,
  resolveContactPropertyConditions,
  type ResolvedContactPropertyCondition,
} from "./contact-properties"

/**
 * The rules for segments that every surface shares. A segment is a saved filter over a
 * workspace's contacts: a tree of conditions on the property schema, topic subscriptions, the
 * contact's status, its signup date and its last click, in groups that match all or any of their
 * conditions. The root group may hold groups, and a nested group holds conditions only. A
 * segment may also sort its contacts and keep the first N, which a warm-up needs to pick "the
 * newest 1,000". `resolveSegmentFilter` checks a tree against the schema before the database
 * compiles it to SQL.
 */

/** Whether a group needs every condition to hold, or one. */
export const SEGMENT_MATCHES = ["all", "any"] as const

export type SegmentMatch = (typeof SEGMENT_MATCHES)[number]

/** The contact fields a segment filters by besides its properties and topics. */
export const SEGMENT_DATE_FIELDS = ["signedUpAt", "lastClickedAt"] as const

export type SegmentDateField = (typeof SEGMENT_DATE_FIELDS)[number]

/** How a condition on a date field compares. `withinDays` and `olderThanDays` count back from now. */
export const SEGMENT_DATE_OPERATORS = [
  "eq",
  "gt",
  "gte",
  "lt",
  "lte",
  "withinDays",
  "olderThanDays",
  "exists",
  "notExists",
] as const

export type SegmentDateOperator = (typeof SEGMENT_DATE_OPERATORS)[number]

export const SEGMENT_TOPIC_OPERATORS = ["subscribed", "notSubscribed"] as const

type SegmentTopicOperator = (typeof SEGMENT_TOPIC_OPERATORS)[number]

export const SEGMENT_STATUS_OPERATORS = ["in", "notIn"] as const

type SegmentStatusOperator = (typeof SEGMENT_STATUS_OPERATORS)[number]

export const SEGMENT_SORT_DIRECTIONS = ["asc", "desc"] as const

type SegmentSortDirection = (typeof SEGMENT_SORT_DIRECTIONS)[number]

/** A condition on a property of the workspace's schema. */
interface SegmentPropertyCondition extends ContactPropertyCondition {
  field: "property"
}

/**
 * Whether the contact counts as subscribed to a topic, by the rule every send follows
 * (`isSubscribed` in `./topics`).
 */
interface SegmentTopicCondition {
  field: "topic"
  /** The topic's key. */
  topic: string
  operator: SegmentTopicOperator
}

/** A contact's status, as the database stores it. */
type ContactStatus = "pending" | "active" | "unsubscribed" | "bounced" | "complained"

/** Whether the contact's status is one of these. */
interface SegmentStatusCondition {
  field: "status"
  operator: SegmentStatusOperator
  values: ContactStatus[]
}

/**
 * A condition on the signup date or the last click. A date is an ISO 8601 date or date-time, and
 * a calendar date covers the whole UTC day. `withinDays` and `olderThanDays` take a number of
 * days. `exists` and `notExists` apply to the last click only, since every contact signed up.
 */
interface SegmentDateCondition {
  field: SegmentDateField
  operator: SegmentDateOperator
  value?: string | number
}

export type SegmentCondition =
  | SegmentPropertyCondition
  | SegmentTopicCondition
  | SegmentStatusCondition
  | SegmentDateCondition

/** A group inside the root group. It holds conditions only. */
export interface SegmentNestedGroup {
  match: SegmentMatch
  conditions: SegmentCondition[]
}

/** The root of a segment's tree. An empty group matching `all` matches every contact. */
export interface SegmentFilter {
  match: SegmentMatch
  conditions: (SegmentCondition | SegmentNestedGroup)[]
}

/** The order a segment lists its contacts in. A contact without the date sorts last. */
export interface SegmentSort {
  field: SegmentDateField
  direction: SegmentSortDirection
}

/** A topic a condition may name, as the workspace holds it. */
interface SegmentTopic {
  id: string
  key: string
  defaultSubscribed: boolean
}

/** One problem with a tree: where it sits, as indexes into `conditions`, and what is wrong. */
export interface SegmentIssue {
  path: number[]
  message: string
}

/** How a resolved date condition compares: the date property operators a date field can end as. */
type ResolvedDateOperator = Exclude<ContactPropertyOperator, "neq" | "contains">

/** A condition checked against the schema and ready to compile. */
export type ResolvedSegmentCondition =
  | { field: "property"; condition: ResolvedContactPropertyCondition }
  | { field: "topic"; topicId: string; defaultSubscribed: boolean; subscribed: boolean }
  | { field: "status"; statuses: string[]; negate: boolean }
  | {
      field: SegmentDateField
      operator: ResolvedDateOperator
      /** A full ISO string in UTC. */
      value?: string
      /** The end of the day, exclusive, for `eq` on a calendar date. */
      until?: string
    }

export interface ResolvedSegmentGroup {
  match: SegmentMatch
  conditions: (ResolvedSegmentCondition | ResolvedSegmentGroup)[]
}

/** The most conditions a tree holds, its groups' conditions included. */
export const SEGMENT_MAX_CONDITIONS = 50

/** The most conditions one group holds. */
export const SEGMENT_GROUP_MAX_CONDITIONS = 20

/** The longest look back of `withinDays` and `olderThanDays`, ten years. */
export const SEGMENT_MAX_DAYS = 3650

/** The largest `limit` a segment keeps. */
export const SEGMENT_MAX_LIMIT = 10_000_000

export const SEGMENT_NAME_MAX_LENGTH = 100

export const SEGMENT_DESCRIPTION_MAX_LENGTH = 500

/** The date operators each field allows, in the order a menu lists them. */
const DATE_OPERATORS_BY_FIELD: Record<SegmentDateField, readonly SegmentDateOperator[]> = {
  signedUpAt: ["withinDays", "olderThanDays", "eq", "gt", "gte", "lt", "lte"],
  lastClickedAt: [
    "withinDays",
    "olderThanDays",
    "eq",
    "gt",
    "gte",
    "lt",
    "lte",
    "exists",
    "notExists",
  ],
}

/** The operators a condition on a date field may use, in the order a menu lists them. */
export function getSegmentDateOperators(field: SegmentDateField) {
  return DATE_OPERATORS_BY_FIELD[field]
}

/** Whether an item of a group is a nested group rather than a condition. */
export function isSegmentGroup(
  item: SegmentCondition | SegmentNestedGroup,
): item is SegmentNestedGroup {
  return "match" in item
}

/** Whether a date operator takes a number of days rather than a date. */
export function isRelativeDateOperator(operator: SegmentDateOperator) {
  return operator === "withinDays" || operator === "olderThanDays"
}

/** How many conditions a tree holds, its groups' conditions included. */
export function countSegmentConditions(filter: SegmentFilter) {
  return filter.conditions.reduce(
    (total, item) => total + (isSegmentGroup(item) ? item.conditions.length : 1),
    0,
  )
}

/** What a date field is called in a refusal. */
const DATE_FIELD_NAMES: Record<SegmentDateField, string> = {
  signedUpAt: "The signup date",
  lastClickedAt: "The last click",
}

interface ResolveContext {
  definitions: readonly ContactPropertyDefinition[]
  topics: ReadonlyMap<string, SegmentTopic>
  now: Date
  issues: SegmentIssue[]
}

function resolveDateCondition(
  { field, operator, value }: SegmentDateCondition,
  path: number[],
  context: ResolveContext,
): ResolvedSegmentCondition | undefined {
  const name = DATE_FIELD_NAMES[field]

  if (!DATE_OPERATORS_BY_FIELD[field].includes(operator)) {
    context.issues.push({ path, message: `${name} cannot be filtered with "${operator}".` })
    return
  }

  if (isRelativeDateOperator(operator)) {
    const days = typeof value === "string" ? Number(value) : value
    if (days === undefined || !Number.isInteger(days) || days < 1 || days > SEGMENT_MAX_DAYS) {
      context.issues.push({
        path,
        message: `${name} takes a whole number of days from 1 to ${SEGMENT_MAX_DAYS}.`,
      })
      return
    }

    const since = new Date(context.now.getTime() - days * DAY_MS).toISOString()
    return { field, operator: operator === "withinDays" ? "gte" : "lt", value: since }
  }

  // A date field compares like a date property, so it reuses that check and its day rules.
  const definition: ContactPropertyDefinition = { name: field, type: "date", options: [] }
  const { conditions, issues } = resolveContactPropertyConditions(
    [definition],
    [{ property: field, operator, value }],
  )
  const [condition] = conditions
  if (issues.length > 0 || !condition) {
    context.issues.push({
      path,
      message: `${name} takes an ISO 8601 date, such as 2026-12-03 or 2026-12-03T10:00:00Z.`,
    })
    return
  }

  return {
    field,
    operator: condition.operator as ResolvedDateOperator,
    value: typeof condition.value === "string" ? condition.value : undefined,
    until: condition.until,
  }
}

function resolveCondition(
  condition: SegmentCondition,
  path: number[],
  context: ResolveContext,
): ResolvedSegmentCondition | undefined {
  switch (condition.field) {
    case "property": {
      const { conditions, issues } = resolveContactPropertyConditions(context.definitions, [
        { property: condition.property, operator: condition.operator, value: condition.value },
      ])
      const [resolved] = conditions
      if (issues.length > 0 || !resolved) {
        for (const issue of issues) context.issues.push({ path, message: issue.message })
        return
      }
      return { field: "property", condition: resolved }
    }
    case "topic": {
      const topic = context.topics.get(condition.topic)
      if (!topic) {
        context.issues.push({
          path,
          message: `The workspace has no topic "${condition.topic}".`,
        })
        return
      }
      return {
        field: "topic",
        topicId: topic.id,
        defaultSubscribed: topic.defaultSubscribed,
        subscribed: condition.operator === "subscribed",
      }
    }
    case "status": {
      if (condition.values.length === 0) {
        context.issues.push({ path, message: "Pick at least one status." })
        return
      }
      return {
        field: "status",
        statuses: [...new Set(condition.values)],
        negate: condition.operator === "notIn",
      }
    }
    case "signedUpAt":
    case "lastClickedAt":
      return resolveDateCondition(condition, path, context)
  }
}

interface ResolveSegmentOptions {
  /** The workspace's property schema. */
  definitions: readonly ContactPropertyDefinition[]
  /** The workspace's topics that are not deleted. */
  topics: readonly SegmentTopic[]
  /** The moment `withinDays` and `olderThanDays` count back from. */
  now?: Date
}

/**
 * Checks a tree against the workspace: every property is in the schema with an operator and a
 * value its type takes, every topic exists, and every date parses. Answers the tree ready to
 * compile, or every issue with its path. Relative dates become fixed ones at `now`, so a saved
 * segment that counts back from today matches a different set tomorrow.
 */
export function resolveSegmentFilter(
  filter: SegmentFilter,
  { definitions, topics, now = new Date() }: ResolveSegmentOptions,
): { filter: ResolvedSegmentGroup; issues: [] } | { issues: SegmentIssue[] } {
  const context: ResolveContext = {
    definitions,
    topics: new Map(topics.map(topic => [topic.key, topic])),
    now,
    issues: [],
  }

  if (countSegmentConditions(filter) > SEGMENT_MAX_CONDITIONS) {
    return {
      issues: [{ path: [], message: `Use at most ${SEGMENT_MAX_CONDITIONS} conditions.` }],
    }
  }

  const conditions = filter.conditions.flatMap(
    (item, index): (ResolvedSegmentCondition | ResolvedSegmentGroup)[] => {
      if (!isSegmentGroup(item)) {
        const resolved = resolveCondition(item, [index], context)
        return resolved ? [resolved] : []
      }

      const nested = item.conditions.flatMap((condition, nestedIndex) => {
        const resolved = resolveCondition(condition, [index, nestedIndex], context)
        return resolved ? [resolved] : []
      })
      return [{ match: item.match, conditions: nested }]
    },
  )

  if (context.issues.length > 0) return { issues: context.issues }

  return { filter: { match: filter.match, conditions }, issues: [] }
}

/** The issues as one sentence each, for a refusal that lists them. */
export function formatSegmentIssues(issues: readonly SegmentIssue[]) {
  return issues.map(issue => issue.message).join(" ")
}
