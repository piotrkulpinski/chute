import type { QueryClient } from "@tanstack/react-query"
import { createDataTableSearch } from "@underpin/ui/data-table-search"
import { z } from "zod"
import { orpc } from "~/lib/api"
import type { AppInputs, AppOutputs } from "~/lib/api-contract"

/** One suppressed address as the list shows it. */
export type Suppression = AppOutputs["suppressions"]["list"]["data"][number]

type SuppressionReason = Suppression["reason"]

/** Each reason as the list and its filter name it. */
export const SUPPRESSION_REASONS = {
  bounce: "Hard bounce",
  complaint: "Spam complaint",
  manual: "Added by hand",
} as const satisfies Record<SuppressionReason, string>

const REASON_VALUES = Object.keys(SUPPRESSION_REASONS) as [
  SuppressionReason,
  ...SuppressionReason[],
]

export const REASON_OPTIONS = REASON_VALUES.map(value => ({
  value,
  label: SUPPRESSION_REASONS[value],
}))

function isReason(value: string): value is SuppressionReason {
  return (REASON_VALUES as readonly string[]).includes(value)
}

/** The list's search params: the page and its size, the search, and the reason filter. */
export const SUPPRESSIONS_TABLE = createDataTableSearch({
  perPage: 50,
  perPageOptions: [25, 50, 100],
  readFilters: ({ reason }: { reason?: SuppressionReason[] }) => ({ reason: reason ?? [] }),
  writeFilters: filters => {
    const reasons = filters.reason?.filter(isReason) ?? []
    return { reason: reasons.length > 0 ? reasons : undefined }
  },
})

/** The route's search schema: the table's params and the reason filter, a stale value dropped. */
export const suppressionsSearchSchema = SUPPRESSIONS_TABLE.schema.extend({
  // One reason arrives as a plain value (`?reason=bounce`), several as an array.
  reason: z
    .union([z.array(z.enum(REASON_VALUES)), z.enum(REASON_VALUES).transform(reason => [reason])])
    .optional()
    .catch(undefined),
})

type SuppressionsSearch = z.infer<typeof suppressionsSearchSchema>

function getListSuppressionsInput(
  workspace: string,
  search: SuppressionsSearch,
): AppInputs["suppressions"]["list"] {
  const state = SUPPRESSIONS_TABLE.read(search)

  return {
    workspace,
    page: state.page ?? 1,
    perPage: state.perPage ?? 50,
    query: state.search,
    reason: search.reason,
  }
}

/** The page of suppressions the list's URL names. */
export function suppressionsQuery(workspace: string, search: SuppressionsSearch) {
  return orpc.suppressions.list.queryOptions({
    input: getListSuppressionsInput(workspace, search),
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
