import {
  CONTACT_PROPERTY_OPERATORS,
  type ContactPropertyOperator,
  type ContactPropertyValue,
} from "@chute/core/contact-properties"
import { CONTACT_SOURCE_MAX_LENGTH } from "@chute/core/contacts"
import { keepPreviousData, type QueryClient } from "@tanstack/react-query"
import { formatDate } from "@underpin/utils"
import { z } from "zod"
import { orpc } from "~/lib/api"
import type { AppInputs, AppOutputs } from "~/lib/api-contract"
import { createPagedTableSearch, getEnumListParam, getPageInput } from "~/lib/data-tables"
import { getEnumValues, isOneOf } from "~/lib/enums"
import type { ToneLabel } from "~/lib/tone"

/** One contact as the table lists it and its page shows it. */
export type Contact = AppOutputs["contacts"]["get"]

export type ContactStatus = Contact["status"]

/** The answer of a CSV import: the counts and every refused row. */
export type ContactImportResult = AppOutputs["contacts"]["import"]

/**
 * Each status as a badge shows it: an active contact green, one waiting on confirmation neutral,
 * one who left amber, and one whose address failed or complained red.
 */
export const CONTACT_STATUSES = {
  active: { label: "Active", tone: "success" },
  pending: { label: "Pending", tone: "neutral" },
  unsubscribed: { label: "Unsubscribed", tone: "warning" },
  bounced: { label: "Bounced", tone: "danger" },
  complained: { label: "Complained", tone: "danger" },
} as const satisfies Record<ContactStatus, ToneLabel>

const STATUS_VALUES = getEnumValues(CONTACT_STATUSES)

export const STATUS_OPTIONS = STATUS_VALUES.map(value => ({
  value,
  label: CONTACT_STATUSES[value].label,
}))

/** How a filter reads each operator. */
const OPERATOR_LABELS = {
  eq: "is",
  neq: "is not",
  gt: "is after",
  gte: "is on or after",
  lt: "is before",
  lte: "is on or before",
  contains: "contains",
  exists: "is set",
  notExists: "is not set",
} as const satisfies Record<ContactPropertyOperator, string>

/** How a number reads the comparisons, where "after" would not fit. */
const NUMBER_OPERATOR_LABELS: Partial<Record<ContactPropertyOperator, string>> = {
  gt: "is more than",
  gte: "is at least",
  lt: "is less than",
  lte: "is at most",
}

/** An operator as a filter reads it for a property of this type. */
export function getOperatorLabel(operator: ContactPropertyOperator, type: string) {
  return (
    (type === "number" ? NUMBER_OPERATOR_LABELS[operator] : undefined) ?? OPERATOR_LABELS[operator]
  )
}

const conditionSchema = z.object({
  property: z.string().min(1),
  operator: z.enum(CONTACT_PROPERTY_OPERATORS),
  value: z.union([z.string(), z.number(), z.boolean()]).optional(),
})

/** One property condition, as the URL holds it and the API takes it. */
export type ContactCondition = z.infer<typeof conditionSchema>

interface ContactFilterSearch {
  status?: ContactStatus[]
  source?: string[]
  where?: ContactCondition[]
}

/** A property condition as the table's filters hold it, one JSON string per condition. */
export function formatCondition(condition: ContactCondition) {
  return JSON.stringify(condition)
}

/** The property conditions in the table's filters. One the URL garbled is dropped. */
export function parseConditions(values: readonly string[] | undefined) {
  return (values ?? []).flatMap(value => {
    try {
      const result = conditionSchema.safeParse(JSON.parse(value))
      return result.success ? [result.data] : []
    } catch {
      return []
    }
  })
}

/**
 * Keep property conditions in the table's filters so "Clear filters" drops them with status
 * and source, and an empty result reads as filtered.
 */
export const CONTACTS_TABLE = createPagedTableSearch({
  readFilters: ({ status, source, where }: ContactFilterSearch) => ({
    status: status ?? [],
    source: source ?? [],
    where: (where ?? []).map(formatCondition),
  }),
  writeFilters: filters => {
    const statuses = filters.status?.filter(status => isOneOf(STATUS_VALUES, status)) ?? []
    const conditions = parseConditions(filters.where)
    return {
      status: statuses.length > 0 ? statuses : undefined,
      source: filters.source?.length ? filters.source : undefined,
      where: conditions.length > 0 ? conditions : undefined,
    }
  },
})

const CONTACT_SOURCE = z.string().trim().min(1).max(CONTACT_SOURCE_MAX_LENGTH)

/** The route drops invalid parameters so an edited link still opens. */
export const contactsSearchSchema = CONTACTS_TABLE.schema.extend({
  status: getEnumListParam(STATUS_VALUES),
  source: z
    .union([z.array(CONTACT_SOURCE), CONTACT_SOURCE.transform(value => [value])])
    .optional()
    .catch(undefined),
  where: z.array(conditionSchema).max(20).optional().catch(undefined),
})

export type ContactsSearch = z.infer<typeof contactsSearchSchema>

/** The filters a list and an export share, read from the table's URL. */
function getFilterInput(workspace: string, search: ContactsSearch) {
  return {
    workspace,
    query: CONTACTS_TABLE.read(search).search,
    status: search.status,
    source: search.source,
    where: search.where,
  }
}

/**
 * The page of contacts the table's URL names. The last page stays on screen while the next loads.
 */
export function contactsQuery(workspace: string, search: ContactsSearch) {
  const input: AppInputs["contacts"]["list"] = {
    ...getFilterInput(workspace, search),
    ...getPageInput(CONTACTS_TABLE.read(search)),
  }

  return orpc.contacts.list.queryOptions({
    input,
    placeholderData: keepPreviousData,
    select: ({ data, total }) => ({ items: data, total }),
  })
}

export function contactSourcesQuery(workspace: string) {
  return orpc.contacts.sources.queryOptions({
    input: { workspace },
    select: ({ data }) => data,
  })
}

/** The export request for the contacts the table's URL shows, every page of them. */
export function getExportInput(
  workspace: string,
  search: ContactsSearch,
): AppInputs["contacts"]["export"] {
  return getFilterInput(workspace, search)
}

/** One contact, by id. */
export function contactQuery(workspace: string, contact: string) {
  return orpc.contacts.get.queryOptions({ input: { workspace, contact } })
}

/** The messages sent to one address, newest first. */
export function contactMessagesQuery(workspace: string, email: string) {
  return orpc.messages.list.queryOptions({ input: { workspace, to: email, perPage: 20 } })
}

/** A contact write stales every list and page of contacts. */
export async function invalidateContacts(queryClient: QueryClient) {
  await queryClient.invalidateQueries({ queryKey: orpc.contacts.key() })
}

/** A contact's name, or undefined when it has neither part. */
export function formatContactName({
  firstName,
  lastName,
}: Pick<Contact, "firstName" | "lastName">) {
  const name = [firstName, lastName].filter(Boolean).join(" ")
  return name === "" ? undefined : name
}

/** A date property's day, `2026-12-03` or a full ISO string, as its UTC calendar day. */
export function formatDay(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value

  return formatDate(date, { timeZone: "UTC" })
}

/** A stored property value as a person reads it: a date in their locale, a boolean as Yes or No. */
export function formatPropertyValue(value: ContactPropertyValue | undefined, type: string) {
  if (value === undefined) return
  if (typeof value === "boolean") return value ? "Yes" : "No"
  if (type === "date" && typeof value === "string") return formatDay(value)

  return String(value)
}
