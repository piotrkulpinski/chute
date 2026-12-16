import { getContactPropertyOperators } from "@chute/core/contact-properties"
import {
  getSegmentDateOperators,
  isRelativeDateOperator,
  countSegmentConditions,
  SEGMENT_DESCRIPTION_MAX_LENGTH,
  SEGMENT_MAX_LIMIT,
  SEGMENT_NAME_MAX_LENGTH,
  type SegmentCondition,
  type SegmentDateField,
  type SegmentDateOperator,
  type SegmentFilter,
  type SegmentSort,
} from "@chute/core/segments"
import type { QueryClient } from "@tanstack/react-query"
import { formatCount, formatNumber, getPagination } from "@underpin/utils"
import { z } from "zod"
import { orpc } from "~/lib/api"
import type { AppOutputs } from "~/lib/api-contract"
import type { ContactProperty } from "~/lib/contact-properties"
import { createPagedTableSearch, getPageInput } from "~/lib/data-tables"
import { getEnumValues } from "~/lib/enums"
import type { Topic } from "~/lib/topics"

export type Segment = AppOutputs["segments"]["get"]
type SegmentsSearch = z.infer<typeof SEGMENTS_TABLE.schema>

/**
 * What a condition filters by, as the builder's first menu names it: a property or a topic by
 * its name, or one of the contact's own fields.
 */
export type ConditionSubject =
  | `property:${string}`
  | `topic:${string}`
  | "status"
  | SegmentDateField

/** The order menu's choices, a date field and a direction. A segment without a sort keeps the first. */
export const SORT_OPTIONS = {
  "signedUpAt:desc": "Newest signups first",
  "signedUpAt:asc": "Oldest signups first",
  "lastClickedAt:desc": "Latest clicks first",
  "lastClickedAt:asc": "Earliest clicks first",
} as const

export type SortOption = keyof typeof SORT_OPTIONS

export const SEGMENTS_TABLE = createPagedTableSearch()

const SORT_VALUES = getEnumValues(SORT_OPTIONS)

/** The days a new count-of-days condition starts with. */
export const DEFAULT_DAYS = 30

/** Each date field as the builder names it. */
export const DATE_FIELD_LABELS = {
  signedUpAt: "Signup date",
  lastClickedAt: "Last click",
} as const satisfies Record<SegmentDateField, string>

const DATE_OPERATOR_LABELS = {
  withinDays: "is within the last",
  olderThanDays: "is older than",
  eq: "is on",
  gt: "is after",
  gte: "is on or after",
  lt: "is before",
  lte: "is on or before",
  exists: "is set",
  notExists: "is not set",
} as const satisfies Record<SegmentDateOperator, string>

/** How a date field's menu reads its operators. The last click reads "has clicked" instead of "is set". */
export function getDateOperatorLabel(field: SegmentDateField, operator: SegmentDateOperator) {
  if (field === "lastClickedAt" && operator === "exists") return "has clicked"
  if (field === "lastClickedAt" && operator === "notExists") return "has never clicked"
  return DATE_OPERATOR_LABELS[operator]
}

// The list is cached by workspace. Select one page before mounting its live contact counts.
export function segmentsQuery(workspace: string, search: SegmentsSearch) {
  const state = SEGMENTS_TABLE.read(search)
  const term = state.search?.trim().toLowerCase()
  const { skip, take } = getPagination(getPageInput(state))

  return orpc.segments.list.queryOptions({
    input: { workspace },
    select: ({ data }) => {
      const matches = term
        ? data.filter(
            segment =>
              segment.name.toLowerCase().includes(term) ||
              segment.description?.toLowerCase().includes(term),
          )
        : data
      return { items: matches.slice(skip, skip + take), total: matches.length }
    },
  })
}

/** One segment, by id. */
export function segmentQuery(workspace: string, id: string) {
  return orpc.segments.get.queryOptions({ input: { workspace, id } })
}

/** How many contacts a saved segment holds now. */
export function segmentCountQuery(workspace: string, id: string) {
  return orpc.segments.count.queryOptions({ input: { workspace, id } })
}

/** A segment write stales every segment and its count. */
export async function invalidateSegments(queryClient: QueryClient) {
  await queryClient.invalidateQueries({ queryKey: orpc.segments.key() })
}

/** A segment's sort as the order menu's value. A segment without one keeps newest signups first. */
export function formatSortOption(sort: SegmentSort | null): SortOption {
  return sort ? `${sort.field}:${sort.direction}` : "signedUpAt:desc"
}

/** The order menu's value as a segment's sort. */
export function parseSortOption(option: SortOption): SegmentSort {
  const [field, direction] = option.split(":") as [SegmentDateField, SegmentSort["direction"]]
  return { field, direction }
}

/** The subject a condition filters by. */
export function getConditionSubject(condition: SegmentCondition): ConditionSubject {
  switch (condition.field) {
    case "property":
      return `property:${condition.property}`
    case "topic":
      return `topic:${condition.topic}`
    default:
      return condition.field
  }
}

/** A fresh condition on a subject, with its first operator and no value yet. */
export function getDefaultCondition(
  subject: ConditionSubject,
  properties: readonly ContactProperty[],
): SegmentCondition {
  if (subject.startsWith("property:")) {
    const name = subject.slice("property:".length)
    const property = properties.find(candidate => candidate.name === name)
    const operator = property ? getContactPropertyOperators(property.type)[0] : "eq"
    return { field: "property", property: name, operator: operator ?? "eq", value: "" }
  }
  if (subject.startsWith("topic:")) {
    return { field: "topic", topic: subject.slice("topic:".length), operator: "subscribed" }
  }
  if (subject === "status") return { field: "status", operator: "in", values: ["active"] }

  const field = subject as SegmentDateField
  return { field, operator: getSegmentDateOperators(field)[0] ?? "withinDays", value: DEFAULT_DAYS }
}

/** The first condition a new segment or group starts with. */
export function getFirstCondition(
  properties: readonly ContactProperty[],
  topics: readonly Topic[],
): SegmentCondition {
  const topic = topics[0]
  if (topic) return getDefaultCondition(`topic:${topic.key}`, properties)
  return getDefaultCondition("status", properties)
}

/** Whether a date condition's value is a number of days. */
export function isDaysCondition(condition: SegmentCondition) {
  return (
    (condition.field === "signedUpAt" || condition.field === "lastClickedAt") &&
    isRelativeDateOperator(condition.operator)
  )
}

/** How many conditions a segment holds, as its list row says it. */
export function formatConditionCount(filter: SegmentFilter) {
  const count = countSegmentConditions(filter)
  // An empty "all" holds every contact, and an empty "any" holds none.
  if (count === 0) return filter.match === "all" ? "Every contact" : "No contacts"
  return formatCount(count, "condition")
}

// The order only affects which contacts a segment includes when it has a limit.
export function formatSegmentScope({ sort, limit }: Pick<Segment, "sort" | "limit">) {
  if (limit === null) return
  return `Limit ${formatNumber(limit)} · ${SORT_OPTIONS[formatSortOption(sort)]}`
}

/** The segment form's own fields. The builder checks the tree, and the API checks it again. */
export const segmentFormSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Give the segment a name.")
    .max(SEGMENT_NAME_MAX_LENGTH, `Use at most ${SEGMENT_NAME_MAX_LENGTH} characters.`),
  description: z
    .string()
    .trim()
    .max(
      SEGMENT_DESCRIPTION_MAX_LENGTH,
      `Use at most ${SEGMENT_DESCRIPTION_MAX_LENGTH} characters.`,
    ),
  sort: z.enum(SORT_VALUES),
  limit: z
    .number()
    .int("Use a whole number.")
    .min(1, "Keep at least 1 contact.")
    .max(SEGMENT_MAX_LIMIT, `Keep at most ${formatNumber(SEGMENT_MAX_LIMIT)} contacts.`)
    .nullable(),
  filter: z.custom<SegmentFilter>(),
})

export type SegmentFormValues = z.input<typeof segmentFormSchema>
