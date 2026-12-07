import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { Card } from "@underpin/ui/card"
import { CopyInput } from "@underpin/ui/copy-input"
import { DetailRow } from "@underpin/ui/detail-row"
import { Form } from "@underpin/ui/form"
import { FormSection } from "@underpin/ui/form-section"
import { toast } from "sonner"
import { orpc } from "~/lib/api"
import { submit, useAppForm } from "~/lib/forms"
import { invalidateWorkspaces, type Workspace, workspaceDetailsSchema } from "~/lib/workspaces"

interface WorkspaceSectionProps {
  workspace: Workspace
}

/**
 * "General" in a workspace's settings: its name and slug, and the id an API call may use in
 * the slug's place. A new slug moves the page to its new URL.
 */
export function WorkspaceSection({ workspace }: WorkspaceSectionProps) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()

  const update = useMutation(
    orpc.workspaces.update.mutationOptions({
      onSuccess: () => invalidateWorkspaces(queryClient),
    }),
  )

  const form = useAppForm({
    defaultValues: { name: workspace.name, slug: workspace.slug },
    validators: { onDynamic: workspaceDetailsSchema },
    onSubmit: async ({ value, formApi }) => {
      const { name, slug } = workspaceDetailsSchema.parse(value)
      const saved = await submit(
        formApi,
        () => update.mutateAsync({ workspace: workspace.id, name, slug }),
        { conflictField: "slug" },
      )
      if (!saved) return

      toast.success("Workspace saved")
      // What was saved is the new baseline, so the form reads as untouched again.
      formApi.reset({ name: saved.name, slug: saved.slug })
      if (saved.slug !== workspace.slug) {
        void navigate({
          to: "/$workspace/settings/$section",
          params: { workspace: saved.slug, section: "general" },
          replace: true,
        })
      }
    },
  })

  return (
    <Card>
      <FormSection
        render={<Form form={form} />}
        title="Details"
        description="How this workspace is named."
        footer={<form.SaveChangesButton />}
      >
        <form.AppField name="name">
          {field => (
            <field.TextField
              layout="rows"
              label="Name"
              description="Shown in the workspace switcher."
              maxLength={100}
            />
          )}
        </form.AppField>

        <form.AppField name="slug">
          {field => (
            <field.TextField
              layout="rows"
              label="Slug"
              description="Names the workspace in API paths and the app’s URLs. A new slug breaks every call that uses the old one."
              maxLength={48}
            />
          )}
        </form.AppField>

        <DetailRow
          density="form"
          label="Workspace ID"
          description="Never changes. An API call may use it in the slug’s place."
        >
          <CopyInput value={workspace.id} aria-label="Workspace ID" className="font-mono text-xs" />
        </DetailRow>
      </FormSection>
    </Card>
  )
}
