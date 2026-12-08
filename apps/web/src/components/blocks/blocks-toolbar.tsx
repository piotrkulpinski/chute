import type { DataTableToolbarContext } from "@underpin/ui/data-table"
import { TableFacetFilter, TableToolbar } from "@underpin/ui/table-toolbar"
import { TableSearch } from "~/components/table-search"
import { KIND_OPTIONS } from "~/lib/blocks"

type BlocksToolbarProps = Pick<DataTableToolbarContext, "state" | "setState">

/** The list's search and its kind filter. */
export function BlocksToolbar({ state, setState }: BlocksToolbarProps) {
  const kinds = state.filters?.kind ?? []

  return (
    <TableToolbar
      search={
        <TableSearch
          state={state}
          setState={setState}
          placeholder="Address or domain"
          label="Search blocked addresses and domains"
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
