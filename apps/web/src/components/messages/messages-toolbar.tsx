import type { DataTableToolbarContext } from "@underpin/ui/data-table"
import { TableFacetFilter, TableToolbar } from "@underpin/ui/table-toolbar"
import { TableSearch } from "~/components/table-search"
import { SENT_OPTIONS, STATUS_OPTIONS, STREAM_OPTIONS } from "~/lib/messages"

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
        <TableSearch
          state={state}
          setState={setState}
          placeholder="Recipient or id"
          label="Search messages"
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
