import type { DataTableToolbarContext } from "@underpin/ui/data-table"
import { TableFacetFilter, TableToolbar } from "@underpin/ui/table-toolbar"
import { TableSearch } from "~/components/table-search"
import { STATUS_OPTIONS } from "~/lib/broadcasts"

type BroadcastsToolbarProps = Pick<DataTableToolbarContext, "state" | "setState">

export function BroadcastsToolbar({ state, setState }: BroadcastsToolbarProps) {
  const statuses = state.filters?.status ?? []

  return (
    <TableToolbar
      search={
        <TableSearch
          state={state}
          setState={setState}
          placeholder="Subject or topic"
          label="Search broadcasts"
        />
      }
      activeFilters={statuses.length > 0 ? 1 : 0}
      onClearFilters={() => setState({ filters: {} })}
    >
      <TableFacetFilter
        label="Status"
        options={STATUS_OPTIONS}
        value={statuses}
        onValueChange={value => setState({ filters: { status: value } })}
      />
    </TableToolbar>
  )
}
