import {
  CONTACT_PROPERTY_OPERATORS,
  getContactPropertyOperators,
  isValueOperator,
} from "@chute/core/contact-properties"
import { useAppForm } from "@underpin/ui/app-form"
import { Button } from "@underpin/ui/button"
import { FormDialogBody } from "@underpin/ui/dialog"
import { Form } from "@underpin/ui/form"
import { FilterIcon } from "@underpin/ui/icons"
import { z } from "zod"
import { FormDialogButton } from "~/components/form-dialog-button"
import type { ContactProperty } from "~/lib/contact-properties"
import { type ContactCondition, formatDay, getOperatorLabel } from "~/lib/contacts"

const BOOLEAN_ITEMS = { true: "Yes", false: "No" }

const CONDITION_FORM_SCHEMA = z
  .object({
    property: z.string().min(1, "Pick a property."),
    operator: z.enum(CONTACT_PROPERTY_OPERATORS),
    value: z.string(),
  })
  .refine(value => !isValueOperator(value.operator) || value.value.trim() !== "", {
    message: "Give the value to compare with.",
    path: ["value"],
  })

interface PropertyFilterFormProps {
  properties: ContactProperty[]
  onAdd: (condition: ContactCondition) => void
}

/** The Filter by property dialog's body: a property, how to compare it, and the value. */
function PropertyFilterForm({ properties, onAdd }: PropertyFilterFormProps) {
  const first = properties[0]

  const form = useAppForm({
    defaultValues: {
      property: first?.name ?? "",
      operator: "eq" as ContactCondition["operator"],
      value: "",
    },
    validators: { onDynamic: CONDITION_FORM_SCHEMA },
    onSubmit: ({ value }) => {
      const condition = CONDITION_FORM_SCHEMA.parse(value)
      onAdd({
        property: condition.property,
        operator: condition.operator,
        value: isValueOperator(condition.operator) ? condition.value.trim() : undefined,
      })
    },
  })

  const propertyItems = Object.fromEntries(
    properties.map(property => [property.name, property.label]),
  )

  return (
    <Form form={form} className="contents">
      <FormDialogBody
        title="Filter by property"
        description="Show only the contacts whose property matches."
        submit={<form.SubmitButton>Add filter</form.SubmitButton>}
      >
        <form.AppField
          name="property"
          listeners={{
            // Another type may not offer the operator or read the value, so both start over.
            onChange: () => {
              form.setFieldValue("operator", "eq")
              form.setFieldValue("value", "")
            },
          }}
        >
          {field => <field.SelectField label="Property" items={propertyItems} />}
        </form.AppField>

        <form.Subscribe selector={state => state.values}>
          {({ property: name, operator }) => {
            const property = properties.find(candidate => candidate.name === name)
            if (!property) return

            const operatorItems = Object.fromEntries(
              getContactPropertyOperators(property.type).map(option => [
                option,
                getOperatorLabel(option, property.type),
              ]),
            )

            return (
              <>
                <form.AppField name="operator">
                  {field => <field.SelectField label="Condition" items={operatorItems} />}
                </form.AppField>

                {isValueOperator(operator) && (
                  <form.AppField name="value">
                    {field => {
                      if (property.type === "enum") {
                        const items = Object.fromEntries(
                          property.options.map(option => [option, option]),
                        )
                        return (
                          <field.SelectField label="Value" items={items} placeholder="Pick one" />
                        )
                      }
                      if (property.type === "boolean") {
                        return (
                          <field.SelectField
                            label="Value"
                            items={BOOLEAN_ITEMS}
                            placeholder="Pick one"
                          />
                        )
                      }
                      if (property.type === "date") {
                        return <field.DateField label="Value" formatDay={formatDay} />
                      }

                      return (
                        <field.TextField
                          label="Value"
                          inputMode={property.type === "number" ? "decimal" : undefined}
                        />
                      )
                    }}
                  </form.AppField>
                )}
              </>
            )
          }}
        </form.Subscribe>
      </FormDialogBody>
    </Form>
  )
}

interface PropertyFilterButtonProps {
  properties: ContactProperty[]
  onAdd: (condition: ContactCondition) => void
}

/** The toolbar's Property button, which adds one property condition to the table's filters. */
export function PropertyFilterButton({ properties, onAdd }: PropertyFilterButtonProps) {
  return (
    <FormDialogButton
      trigger={
        <Button variant="secondary" prefix={<FilterIcon />} disabled={properties.length === 0}>
          Property…
        </Button>
      }
    >
      {close => (
        <PropertyFilterForm
          properties={properties}
          onAdd={condition => {
            onAdd(condition)
            close()
          }}
        />
      )}
    </FormDialogButton>
  )
}
