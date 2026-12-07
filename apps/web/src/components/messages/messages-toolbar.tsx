import type { DataTableToolbarContext } from "@underpin/ui/data-table"
import { SearchInput } from "@underpin/ui/search-input"
import { TableFacetFilter, TableToolbar } from "@underpin/ui/table-toolbar"
import { SENT_OPTIONS, STATUS_OPTIONS, STREAM_OPTIONS } from "~/lib/messages"

// How long the typing in the search pauses before it reaches the URL and runs the list.
const SEARCH_DEBOUNCE_MS = 250

type MessagesToolbarProps = Pick<DataTableToolbarContext, "state" | "setState">

/** The log's search and its three filters: status, stream and how far back it reaches. */
export function MessagesToolbar({ state, setState }: MessagesToolbarProps) {
  const filters = state.filters ?? {}

  function setFilter(field: string, value: string[]) {
    setState({ filters: { ...filters, [field]: value } })
  }

  return (
    <TableToolbar
      search={
        <SearchInput
          value={state.search ?? ""}
          placeholder="Recipient or id"
          aria-label="Search messages"
          debounce={SEARCH_DEBOUNCE_MS}
          onValueChange={value => setState({ search: value })}
        />
      }
      activeFilters={Object.values(filters).filter(values => values.length > 0).length}
      onClearFilters={() => setState({ filters: {} })}
    >
      <TableFacetFilter
        label="Status"
        options={STATUS_OPTIONS}
        value={filters.status ?? []}
        onValueChange={value => setFilter("status", value)}
      />
      <TableFacetFilter
        label="Stream"
        options={STREAM_OPTIONS}
        value={filters.stream ?? []}
        multiple={false}
        onValueChange={value => setFilter("stream", value)}
      />
      <TableFacetFilter
        label="Created"
        options={SENT_OPTIONS}
        value={filters.sent ?? []}
        multiple={false}
        onValueChange={value => setFilter("sent", value)}
      />
    </TableToolbar>
  )
}
