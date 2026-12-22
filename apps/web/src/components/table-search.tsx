import type { DataTableToolbarContext } from "@underpin/ui/data-table"
import { SearchInput } from "@underpin/ui/search-input"

const SEARCH_DEBOUNCE_MS = 250

interface TableSearchProps extends Pick<DataTableToolbarContext, "state" | "setState"> {
  placeholder: string
  /** The accessible name, saying what the search looks through. */
  label: string
}

export function TableSearch({ state, setState, placeholder, label }: TableSearchProps) {
  return (
    <SearchInput
      value={state.search ?? ""}
      placeholder={placeholder}
      aria-label={label}
      debounce={SEARCH_DEBOUNCE_MS}
      onValueChange={value => setState({ search: value })}
    />
  )
}
