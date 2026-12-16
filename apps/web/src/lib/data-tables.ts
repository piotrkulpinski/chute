import { createDataTableSearch, type DataTableSearchOptions } from "@underpin/ui/data-table-search"
import { z } from "zod"

/**
 * What every list the API pages shares: the page sizes, the param of a filter with several
 * values, and the page a request asks for. The messages log (`src/lib/messages.ts`) uses each.
 */

const PER_PAGE = 50

/**
 * A filter param that holds several values: one arrives as a plain value (`?kind=domain`),
 * several as an array. A stale value drops the whole filter rather than failing the page.
 */
export function getListParam<T extends z.ZodType>(item: T) {
  return z
    .union([z.array(item), item.transform(value => [value])])
    .optional()
    .catch(undefined)
}

export function getEnumListParam<Value extends string>(values: readonly [Value, ...Value[]]) {
  return getListParam(z.enum(values))
}

/** A paged list's search params, with the page sizes every list offers. */
export function createPagedTableSearch(
  options: Pick<DataTableSearchOptions<{}>, "readFilters" | "writeFilters"> = {},
) {
  return createDataTableSearch({ perPage: PER_PAGE, perPageOptions: [25, 50, 100], ...options })
}

type PagedTableState = ReturnType<ReturnType<typeof createPagedTableSearch>["read"]>

/** The page and its size a list request asks for, from the table's state. */
export function getPageInput(state: PagedTableState) {
  return { page: state.page ?? 1, perPage: state.perPage ?? PER_PAGE }
}
