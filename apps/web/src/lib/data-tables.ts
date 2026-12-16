import type { UseQueryResult } from "@tanstack/react-query"
import { createDataTableSearch, type DataTableSearchOptions } from "@underpin/ui/data-table-search"
import { formatCount, formatNumber } from "@underpin/utils"
import { z } from "zod"

type TableQuery = Pick<UseQueryResult<{ total: number }>, "data" | "isPlaceholderData">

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
  const table = createDataTableSearch({
    perPage: PER_PAGE,
    perPageOptions: [25, 50, 100],
    ...options,
  })

  function formatCountLabel(search: Record<string, unknown>, query: TableQuery) {
    if (!query.data || query.isPlaceholderData) return

    const state = table.read(search)
    const filtered =
      !!state.search?.trim() || Object.values(state.filters ?? {}).some(values => values.length > 0)
    const { total } = query.data
    return filtered ? formatCount(total, "match", "matches") : formatNumber(total)
  }

  return { ...table, formatCountLabel }
}

type PagedTableState = ReturnType<ReturnType<typeof createPagedTableSearch>["read"]>

export function getPageInput(state: PagedTableState) {
  return { page: state.page ?? 1, perPage: state.perPage ?? PER_PAGE }
}
