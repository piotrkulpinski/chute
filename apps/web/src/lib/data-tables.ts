import type { UseQueryResult } from "@tanstack/react-query"
import { createDataTableSearch, type DataTableSearchOptions } from "@underpin/ui/data-table-search"
import type { DataTableState } from "@underpin/ui/data-table-state"
import {
  useDataTableCountLabel,
  type UseDataTableCountLabelOptions,
} from "@underpin/ui/paged-data-table"
import { z } from "zod"

interface UngroupedTableCountOptions extends UseDataTableCountLabelOptions {
  query: Pick<
    UseQueryResult<{ total: number }>,
    "data" | "dataUpdatedAt" | "isFetching" | "isPlaceholderData"
  >
}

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
  return createDataTableSearch({
    perPage: PER_PAGE,
    perPageOptions: [25, 50, 100],
    ...options,
  })
}

export function getPageInput(state: DataTableState) {
  return { page: state.page ?? 1, perPage: state.perPage ?? PER_PAGE }
}

/** Use only when the total covers every match across all pages, independent of the view. */
export function useUngroupedTableCountLabel({
  query: { data, dataUpdatedAt, isFetching, isPlaceholderData },
  ...options
}: UngroupedTableCountOptions) {
  const query = {
    data: data && { total: data.total, counts: { all: data.total } },
    dataUpdatedAt,
    isFetching,
    isPlaceholderData,
  }
  return useDataTableCountLabel({ ...options, query })
}
