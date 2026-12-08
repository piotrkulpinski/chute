import type { DataTableToolbarContext } from "@underpin/ui/data-table"
import { TableFacetFilter, TableToolbar } from "@underpin/ui/table-toolbar"
import { TableSearch } from "~/components/table-search"
import { REASON_OPTIONS } from "~/lib/suppressions"

type SuppressionsToolbarProps = Pick<DataTableToolbarContext, "state" | "setState">

/** The list's search and its reason filter. */
export function SuppressionsToolbar({ state, setState }: SuppressionsToolbarProps) {
  const reasons = state.filters?.reason ?? []

  return (
    <TableToolbar
      search={
        <TableSearch
          state={state}
          setState={setState}
          placeholder="Address"
          label="Search suppressed addresses"
        />
      }
      activeFilters={reasons.length > 0 ? 1 : 0}
      onClearFilters={() => setState({ filters: {} })}
    >
      <TableFacetFilter
        label="Reason"
        options={REASON_OPTIONS}
        value={reasons}
        onValueChange={value => setState({ filters: { reason: value } })}
      />
    </TableToolbar>
  )
}
