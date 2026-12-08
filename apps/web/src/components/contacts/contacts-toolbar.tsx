import { isValueOperator } from "@chute/core/contact-properties"
import type { DataTableToolbarContext } from "@underpin/ui/data-table"
import { TableFacetFilter, TableFilterChip, TableToolbar } from "@underpin/ui/table-toolbar"
import { PropertyFilterButton } from "~/components/contacts/property-filter-dialog"
import { TableSearch } from "~/components/table-search"
import type { ContactProperty } from "~/lib/contact-properties"
import {
  type ContactCondition,
  formatCondition,
  formatDay,
  getOperatorLabel,
  parseConditions,
  STATUS_OPTIONS,
} from "~/lib/contacts"

/** A condition's value as its chip shows it. */
function formatConditionValue(condition: ContactCondition, property: ContactProperty | undefined) {
  const { value } = condition
  if (value === undefined) return ""
  if (property?.type === "boolean") return String(value) === "true" ? "Yes" : "No"
  if (property?.type === "date") return formatDay(String(value))

  return String(value)
}

interface ContactsToolbarProps extends Pick<DataTableToolbarContext, "state" | "setState"> {
  properties: ContactProperty[]
}

/**
 * The table's search, its status filter, and the property conditions: each one a chip that
 * removes it, then the button that adds another.
 */
export function ContactsToolbar({ state, setState, properties }: ContactsToolbarProps) {
  const filters = state.filters ?? {}
  const statusCount = (filters.status?.length ?? 0) > 0 ? 1 : 0
  const conditions = parseConditions(filters.where)

  function setConditions(next: ContactCondition[]) {
    setState({ filters: { ...filters, where: next.map(formatCondition) } })
  }

  return (
    <TableToolbar
      search={
        <TableSearch
          state={state}
          setState={setState}
          placeholder="Address or name"
          label="Search contacts"
        />
      }
      activeFilters={statusCount + conditions.length}
      onClearFilters={() => setState({ filters: {} })}
    >
      <TableFacetFilter
        label="Status"
        options={STATUS_OPTIONS}
        value={filters.status ?? []}
        onValueChange={value => setState({ filters: { ...filters, status: value } })}
      />

      {conditions.map((condition, index) => {
        const property = properties.find(candidate => candidate.name === condition.property)
        const label = property?.label ?? condition.property

        return (
          <TableFilterChip
            key={`${condition.property}-${condition.operator}-${index}`}
            field={label}
            operator={getOperatorLabel(condition.operator, property?.type ?? "string")}
            value={
              isValueOperator(condition.operator) ? formatConditionValue(condition, property) : ""
            }
            removeLabel={`Remove the ${label} filter`}
            onRemove={() => setConditions(conditions.filter((_, other) => other !== index))}
          />
        )
      })}

      <PropertyFilterButton
        properties={properties}
        onAdd={condition => setConditions([...conditions, condition])}
      />
    </TableToolbar>
  )
}
