import type { DataTableToolbarContext } from "@underpin/ui/data-table"
import { SearchInput } from "@underpin/ui/search-input"
import { TableFacetFilter, TableToolbar } from "@underpin/ui/table-toolbar"
import { REASON_OPTIONS } from "~/lib/suppressions"

// How long the typing in the search pauses before it reaches the URL and runs the list.
const SEARCH_DEBOUNCE_MS = 250

type SuppressionsToolbarProps = Pick<DataTableToolbarContext, "state" | "setState">

/** The list's search and its reason filter. */
export function SuppressionsToolbar({ state, setState }: SuppressionsToolbarProps) {
  const reasons = state.filters?.reason ?? []

  return (
    <TableToolbar
      search={
        <SearchInput
          value={state.search ?? ""}
          placeholder="Address"
          aria-label="Search suppressed addresses"
          debounce={SEARCH_DEBOUNCE_MS}
          onValueChange={value => setState({ search: value })}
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
