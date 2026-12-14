import { formatWorkspaceSlug } from "@chute/core/workspaces"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { useAppForm } from "@underpin/ui/app-form"
import { Dialog, DialogContent, FormDialogBody } from "@underpin/ui/dialog"
import { Form } from "@underpin/ui/form"
import { toast } from "sonner"
import { orpc } from "~/lib/api"
import { submit } from "~/lib/forms"
import { invalidateWorkspaces, newWorkspaceSchema } from "~/lib/workspaces"

interface WorkspaceFormProps {
  onCreated: () => void
}

function WorkspaceForm({ onCreated }: WorkspaceFormProps) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()

  const create = useMutation(
    orpc.workspaces.create.mutationOptions({
      onSuccess: async workspace => {
        await invalidateWorkspaces(queryClient)
        toast.success("Workspace created")
        onCreated()
        void navigate({ to: "/$workspace", params: { workspace: workspace.slug } })
      },
    }),
  )

  const form = useAppForm({
    defaultValues: { name: "", slug: "" },
    validators: { onDynamic: newWorkspaceSchema },
    onSubmit: ({ value, formApi }) => {
      const { name, slug } = newWorkspaceSchema.parse(value)
      // Omit an empty slug so the server derives it from the name.
      return submit(formApi, () => create.mutateAsync({ name, slug: slug || undefined }), {
        conflictField: "slug",
      })
    },
  })

  return (
    <Form form={form} className="contents">
      <FormDialogBody
        title="New workspace"
        description="One workspace per app that sends email, with its own keys, contacts and messages."
        submit={<form.SubmitButton>Create workspace</form.SubmitButton>}
      >
        <form.AppField name="name">
          {field => <field.TextField label="Name" maxLength={100} placeholder="Acme" />}
        </form.AppField>

        <form.Subscribe selector={state => formatWorkspaceSlug(state.values.name)}>
          {derived => (
            <form.AppField name="slug">
              {field => (
                <field.TextField
                  label="Slug"
                  description="How the API and the app’s URLs name this workspace. Left empty, it comes from the name."
                  maxLength={48}
                  placeholder={derived === "" ? "acme" : derived}
                />
              )}
            </form.AppField>
          )}
        </form.Subscribe>
      </FormDialogBody>
    </Form>
  )
}

interface WorkspaceDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

/**
 * New workspace: a name and an optional slug, then the new workspace's first page. The form is
 * a child of the popup, so every opening mounts it fresh.
 */
export function WorkspaceDialog({ open, onOpenChange }: WorkspaceDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="sm">
        <WorkspaceForm onCreated={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  )
}
