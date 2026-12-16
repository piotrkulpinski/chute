import { isValueOperator } from "@chute/core/contact-properties"
import type { DataTableToolbarContext } from "@underpin/ui/data-table"
import { TableFacetFilter, TableFilterChip, TableToolbar } from "@underpin/ui/table-toolbar"
import { uniq } from "@underpin/utils"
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
  sources: string[]
}

export function ContactsToolbar({ state, setState, properties, sources }: ContactsToolbarProps) {
  const filters = state.filters ?? {}
  const statuses = filters.status ?? []
  const selectedSources = filters.source ?? []
  // A saved link can name a source whose last contact was deleted. Keep it removable.
  const sourceOptions = uniq([...sources, ...selectedSources]).map(value => ({
    value,
    label: value,
  }))
  const facetCount = [statuses, selectedSources].filter(values => values.length > 0).length
  const conditions = parseConditions(filters.where)

  function setFilter(field: "status" | "source" | "where", value: string[]) {
    setState({ filters: { ...filters, [field]: value } })
  }

  function setConditions(next: ContactCondition[]) {
    setFilter("where", next.map(formatCondition))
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
      activeFilters={facetCount + conditions.length}
      onClearFilters={() => setState({ filters: {} })}
    >
      <TableFacetFilter
        label="Status"
        options={STATUS_OPTIONS}
        value={statuses}
        onValueChange={value => setFilter("status", value)}
      />
      {sourceOptions.length > 0 && (
        <TableFacetFilter
          label="Source"
          options={sourceOptions}
          value={selectedSources}
          onValueChange={value => setFilter("source", value)}
        />
      )}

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
