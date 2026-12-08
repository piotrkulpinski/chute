import type { DataTableToolbarContext } from "@underpin/ui/data-table"
import { SearchInput } from "@underpin/ui/search-input"

// How long the typing in the search pauses before it reaches the URL and runs the list.
const SEARCH_DEBOUNCE_MS = 250

interface TableSearchProps extends Pick<DataTableToolbarContext, "state" | "setState"> {
  placeholder: string
  /** The accessible name, saying what the search looks through. */
  label: string
}

/** A table toolbar's search, kept in the URL's search state. */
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
