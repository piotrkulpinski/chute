import { keepPreviousData, type QueryClient } from "@tanstack/react-query"
import { z } from "zod"
import { orpc } from "~/lib/api"
import type { AppInputs, AppOutputs } from "~/lib/api-contract"
import { createPagedTableSearch, getEnumListParam, getPageInput } from "~/lib/data-tables"
import { getEnumValues, isOneOf } from "~/lib/enums"

/** One suppressed address as the list shows it. */
export type Suppression = AppOutputs["suppressions"]["list"]["data"][number]

type SuppressionReason = Suppression["reason"]

/** Each reason as the list and its filter name it. */
export const SUPPRESSION_REASONS = {
  bounce: "Hard bounce",
  complaint: "Spam complaint",
  manual: "Added by hand",
} as const satisfies Record<SuppressionReason, string>

const REASON_VALUES = getEnumValues(SUPPRESSION_REASONS)

export const REASON_OPTIONS = REASON_VALUES.map(value => ({
  value,
  label: SUPPRESSION_REASONS[value],
}))

/** The list's search params: the page and its size, the search, and the reason filter. */
export const SUPPRESSIONS_TABLE = createPagedTableSearch({
  readFilters: ({ reason }: { reason?: SuppressionReason[] }) => ({ reason: reason ?? [] }),
  writeFilters: filters => {
    const reasons = filters.reason?.filter(reason => isOneOf(REASON_VALUES, reason)) ?? []
    return { reason: reasons.length > 0 ? reasons : undefined }
  },
})

/** The route's search schema: the table's params and the reason filter, a stale value dropped. */
export const suppressionsSearchSchema = SUPPRESSIONS_TABLE.schema.extend({
  reason: getEnumListParam(REASON_VALUES),
})

type SuppressionsSearch = z.infer<typeof suppressionsSearchSchema>

/**
 * The page of suppressions the list's URL names. The last page stays on screen while the next
 * loads.
 */
export function suppressionsQuery(workspace: string, search: SuppressionsSearch) {
  const state = SUPPRESSIONS_TABLE.read(search)
  const input: AppInputs["suppressions"]["list"] = {
    workspace,
    ...getPageInput(state),
    query: state.search,
    reason: search.reason,
  }

  return orpc.suppressions.list.queryOptions({
    input,
    placeholderData: keepPreviousData,
    select: ({ data, total }) => ({ items: data, total }),
  })
}

/**
 * A removal stales the list and the contacts, since it makes a bounced or complained contact
 * active again.
 */
export async function invalidateSuppressions(queryClient: QueryClient) {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: orpc.suppressions.key() }),
    queryClient.invalidateQueries({ queryKey: orpc.contacts.key() }),
    queryClient.invalidateQueries({ queryKey: orpc.subscriptions.key() }),
  ])
}

/** The Remove suppression form: the reason is required, since it goes into the log. */
export const removeSuppressionSchema = z.object({
  note: z
    .string()
    .trim()
    .min(1, "Say why this address may get email again.")
    .max(500, "Use at most 500 characters."),
})
