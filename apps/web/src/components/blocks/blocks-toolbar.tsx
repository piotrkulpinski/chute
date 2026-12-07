import type { DataTableToolbarContext } from "@underpin/ui/data-table"
import { SearchInput } from "@underpin/ui/search-input"
import { TableFacetFilter, TableToolbar } from "@underpin/ui/table-toolbar"
import { KIND_OPTIONS } from "~/lib/blocks"

// How long the typing in the search pauses before it reaches the URL and runs the list.
const SEARCH_DEBOUNCE_MS = 250

type BlocksToolbarProps = Pick<DataTableToolbarContext, "state" | "setState">

/** The list's search and its kind filter. */
export function BlocksToolbar({ state, setState }: BlocksToolbarProps) {
  const kinds = state.filters?.kind ?? []

  return (
    <TableToolbar
      search={
        <SearchInput
          value={state.search ?? ""}
          placeholder="Address or domain"
          aria-label="Search blocked addresses and domains"
          debounce={SEARCH_DEBOUNCE_MS}
          onValueChange={value => setState({ search: value })}
        />
      }
      activeFilters={kinds.length > 0 ? 1 : 0}
      onClearFilters={() => setState({ filters: {} })}
    >
      <TableFacetFilter
        label="Kind"
        options={KIND_OPTIONS}
        value={kinds}
        onValueChange={value => setState({ filters: { kind: value } })}
      />
    </TableToolbar>
  )
}
