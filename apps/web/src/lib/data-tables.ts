import { createDataTableSearch, type DataTableSearchOptions } from "@underpin/ui/data-table-search"
import { z } from "zod"

const PER_PAGE = 50

/** A single value arrives as a scalar. One invalid value drops the whole filter. */
export function getListParam<T extends z.ZodType>(item: T) {
  return z
    .union([z.array(item), item.transform(value => [value])])
    .optional()
    .catch(undefined)
}

export function getEnumListParam<Value extends string>(values: readonly [Value, ...Value[]]) {
  return getListParam(z.enum(values))
}

export function createPagedTableSearch(
  options: Pick<DataTableSearchOptions<{}>, "readFilters" | "writeFilters"> = {},
) {
  return createDataTableSearch({ perPage: PER_PAGE, perPageOptions: [25, 50, 100], ...options })
}

type PagedTableState = ReturnType<ReturnType<typeof createPagedTableSearch>["read"]>

export function getPageInput(state: PagedTableState) {
  return { page: state.page ?? 1, perPage: state.perPage ?? PER_PAGE }
}
