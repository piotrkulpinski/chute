import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Badge } from "@underpin/ui/badge"
import { Button } from "@underpin/ui/button"
import { ConfirmItemDialog } from "@underpin/ui/confirm-dialog"
import { Dialog, DialogContent, useDialogValue } from "@underpin/ui/dialog"
import { EmptyState } from "@underpin/ui/empty-state"
import { Form } from "@underpin/ui/form"
import { useState } from "react"
import { toast } from "sonner"
import { FormDialogBody } from "~/components/form-dialog-body"
import { RowAction } from "~/components/row-action"
import { SettingsList, SettingsListRow } from "~/components/settings-list"
import { orpc } from "~/lib/api"
import {
  type ContactProperty,
  contactPropertiesQuery,
  editPropertySchema,
  formatPropertyName,
  invalidateContactProperties,
  newPropertySchema,
  parseOptions,
  PROPERTY_TYPE_LABELS,
} from "~/lib/contact-properties"
import { submit, useAppForm } from "~/lib/forms"
import { ContactsIcon, DeleteIcon, EditIcon, PlusIcon } from "~/lib/icons"
import { toastError } from "~/lib/toast"
import type { Workspace } from "~/lib/workspaces"

const OPTIONS_DESCRIPTION = "One per line, in the order a menu lists them."

interface NewPropertyFormProps {
  workspace: Workspace
  onDone: () => void
}

/**
 * The New property dialog's body. The name follows the label until it is edited, since most
 * properties are named after their label.
 */
function NewPropertyForm({ workspace, onDone }: NewPropertyFormProps) {
  const queryClient = useQueryClient()
  const create = useMutation(
    orpc.contactProperties.create.mutationOptions({
      onSuccess: () => invalidateContactProperties(queryClient),
    }),
  )

  const form = useAppForm({
    defaultValues: { label: "", name: "", type: "string", options: "" },
    validators: { onDynamic: newPropertySchema },
    onSubmit: async ({ value, formApi }) => {
      const input = newPropertySchema.parse(value)
      const created = await submit(
        formApi,
        () =>
          create.mutateAsync({
            workspace: workspace.id,
            label: input.label,
            name: input.name,
            type: input.type,
            options: input.type === "enum" ? parseOptions(input.options) : [],
          }),
        { conflictField: "name" },
      )
      if (!created) return

      toast.success("Property added")
      onDone()
    },
  })

  return (
    <Form form={form} className="contents">
      <FormDialogBody
        title="New property"
        description="A field every contact of this workspace may hold. Its name and type stay fixed once added."
        submit={<form.SubmitButton>Add property</form.SubmitButton>}
      >
        <form.AppField
          name="label"
          listeners={{
            onChange: ({ value }) => {
              if (form.getFieldMeta("name")?.isDirty) return
              form.setFieldValue("name", formatPropertyName(value), { dontUpdateMeta: true })
            },
          }}
        >
          {field => <field.TextField label="Label" maxLength={100} placeholder="Renews on" />}
        </form.AppField>

        <form.AppField name="name">
          {field => (
            <field.TextField
              label="Name"
              description="The key the API and CSV files use."
              maxLength={50}
              placeholder="renews_on"
              className="font-mono"
            />
          )}
        </form.AppField>

        <form.AppField name="type">
          {field => <field.SelectField label="Type" items={PROPERTY_TYPE_LABELS} />}
        </form.AppField>

        <form.Subscribe selector={state => state.values.type}>
          {type =>
            type === "enum" && (
              <form.AppField name="options">
                {field => (
                  <field.TextareaField
                    label="Options"
                    description={OPTIONS_DESCRIPTION}
                    rows={4}
                    placeholder={"free\npro"}
                  />
                )}
              </form.AppField>
            )
          }
        </form.Subscribe>
      </FormDialogBody>
    </Form>
  )
}

interface NewPropertyButtonProps {
  workspace: Workspace
}

/** The page header's New property button and the dialog it opens. */
export function NewPropertyButton({ workspace }: NewPropertyButtonProps) {
  const [open, setOpen] = useState(false)

  return (
    <>
      <Button prefix={<PlusIcon />} onClick={() => setOpen(true)}>
        New property…
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <NewPropertyForm workspace={workspace} onDone={() => setOpen(false)} />
        </DialogContent>
      </Dialog>
    </>
  )
}

interface EditPropertyFormProps {
  workspace: Workspace
  property: ContactProperty
  onDone: () => void
}

/** The Edit property dialog's body: the label, and an `enum` property's options. */
function EditPropertyForm({ workspace, property, onDone }: EditPropertyFormProps) {
  const queryClient = useQueryClient()
  const update = useMutation(
    orpc.contactProperties.update.mutationOptions({
      onSuccess: () => invalidateContactProperties(queryClient),
    }),
  )
  const isEnum = property.type === "enum"

  const form = useAppForm({
    defaultValues: { label: property.label, options: property.options.join("\n") },
    validators: { onDynamic: editPropertySchema },
    onSubmit: async ({ value, formApi }) => {
      const input = editPropertySchema.parse(value)
      const saved = await submit(formApi, () =>
        update.mutateAsync({
          workspace: workspace.id,
          id: property.id,
          label: input.label,
          options: isEnum ? parseOptions(input.options) : undefined,
        }),
      )
      if (!saved) return

      toast.success("Property saved")
      onDone()
    },
  })

  return (
    <Form form={form} className="contents">
      <FormDialogBody
        title={`Edit ${property.label}`}
        description={
          isEnum
            ? "An option that contacts still hold cannot be removed."
            : "The name and type stay fixed, since stored values are keyed and typed by them."
        }
        submit={<form.SubmitButton>Save property</form.SubmitButton>}
      >
        <form.AppField name="label">
          {field => <field.TextField label="Label" maxLength={100} />}
        </form.AppField>

        {isEnum && (
          <form.AppField name="options">
            {field => (
              <field.TextareaField label="Options" description={OPTIONS_DESCRIPTION} rows={5} />
            )}
          </form.AppField>
        )}
      </FormDialogBody>
    </Form>
  )
}

interface PropertyRowProps {
  property: ContactProperty
  onEdit: (property: ContactProperty) => void
  onDelete: (property: ContactProperty) => void
}

function PropertyRow({ property, onEdit, onDelete }: PropertyRowProps) {
  return (
    <SettingsListRow
      name={property.label}
      badges={
        <>
          <span className="font-mono text-ink-muted text-xs">{property.name}</span>
          <Badge variant="outline" size="sm">
            {PROPERTY_TYPE_LABELS[property.type]}
          </Badge>
        </>
      }
      detail={property.type === "enum" ? property.options.join(", ") : undefined}
      actions={
        <div className="flex gap-1.5">
          <RowAction
            tooltip="Edit"
            label={`Edit property: ${property.label}`}
            icon={<EditIcon />}
            onClick={() => onEdit(property)}
          />
          <RowAction
            tooltip="Delete"
            label={`Delete property: ${property.label}`}
            icon={<DeleteIcon />}
            onClick={() => onDelete(property)}
          />
        </div>
      }
    />
  )
}

interface PropertiesSectionProps {
  workspace: Workspace
}

/**
 * "Contact properties" in a workspace's settings: the schema every contact's properties are
 * checked against, in the order they were added.
 */
export function PropertiesSection({ workspace }: PropertiesSectionProps) {
  const queryClient = useQueryClient()
  const [editing, setEditing] = useState<ContactProperty | null>(null)
  const [pendingDelete, setPendingDelete] = useState<ContactProperty | null>(null)
  const shownEditing = useDialogValue(editing)
  const properties = useQuery(contactPropertiesQuery(workspace.id))

  const remove = useMutation(
    orpc.contactProperties.delete.mutationOptions({
      onSuccess: async () => {
        await invalidateContactProperties(queryClient)
        toast.success("Property deleted")
      },
      onError: toastError,
    }),
  )

  return (
    <>
      <SettingsList
        query={properties}
        empty={
          <EmptyState
            size="sm"
            icon={<ContactsIcon />}
            title="No properties yet"
            description="Add one with New property to store a field such as a plan on each contact."
          />
        }
      >
        {property => (
          <PropertyRow
            key={property.id}
            property={property}
            onEdit={setEditing}
            onDelete={setPendingDelete}
          />
        )}
      </SettingsList>

      <Dialog open={editing !== null} onOpenChange={open => !open && setEditing(null)}>
        <DialogContent>
          {shownEditing && (
            <EditPropertyForm
              key={shownEditing.id}
              workspace={workspace}
              property={shownEditing}
              onDone={() => setEditing(null)}
            />
          )}
        </DialogContent>
      </Dialog>

      <ConfirmItemDialog
        item={pendingDelete}
        title="Delete this property?"
        description={property =>
          `Every contact loses its “${property.label}” value. This cannot be undone.`
        }
        action="Delete property"
        onClose={() => setPendingDelete(null)}
        onConfirm={property => remove.mutateAsync({ workspace: workspace.id, id: property.id })}
      />
    </>
  )
}
