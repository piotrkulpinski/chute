import { useMutation, useQueryClient } from "@tanstack/react-query"
import { Card } from "@underpin/ui/card"
import { Form } from "@underpin/ui/form"
import { FormSection } from "@underpin/ui/form-section"
import { toast } from "sonner"
import { orpc } from "~/lib/api"
import { submit, useAppForm } from "~/lib/forms"
import { invalidateWorkspaces, publicPagesSchema, type Workspace } from "~/lib/workspaces"

interface PublicPagesSectionProps {
  workspace: Workspace
}

/**
 * "Public pages" in a workspace's settings: the domain that serves the confirm, unsubscribe and
 * preferences pages, and where a confirmed subscription redirects.
 */
export function PublicPagesSection({ workspace }: PublicPagesSectionProps) {
  const queryClient = useQueryClient()

  const update = useMutation(
    orpc.workspaces.update.mutationOptions({
      onSuccess: () => invalidateWorkspaces(queryClient),
    }),
  )

  const form = useAppForm({
    defaultValues: {
      publicDomain: workspace.publicDomain ?? "",
      confirmRedirectUrl: workspace.confirmRedirectUrl ?? "",
    },
    validators: { onDynamic: publicPagesSchema },
    onSubmit: async ({ value, formApi }) => {
      const parsed = publicPagesSchema.parse(value)
      const saved = await submit(
        formApi,
        () => update.mutateAsync({ workspace: workspace.id, ...parsed }),
        { conflictField: "publicDomain" },
      )
      if (!saved) return

      toast.success("Public pages saved")
      formApi.reset({
        publicDomain: saved.publicDomain ?? "",
        confirmRedirectUrl: saved.confirmRedirectUrl ?? "",
      })
    },
  })

  return (
    <Card>
      <FormSection
        render={<Form form={form} />}
        title="Public pages"
        description="Where people confirm a subscription, unsubscribe and choose their topics."
        footer={<form.SaveChangesButton />}
      >
        <form.AppField name="publicDomain">
          {field => (
            <field.TextField
              layout="rows"
              label="Public domain"
              description="A host pointed at Chute, such as email.example.com. Emails link to it, so a new domain breaks the links in every email sent before."
              placeholder="email.example.com"
              maxLength={253}
            />
          )}
        </form.AppField>

        <form.AppField name="confirmRedirectUrl">
          {field => (
            <field.TextField
              layout="rows"
              label="After confirming"
              description="Where a confirmed subscription goes, such as your site’s thank-you page. Leave it empty to show a page on the public domain."
              placeholder="https://example.com/thanks"
              maxLength={2048}
            />
          )}
        </form.AppField>
      </FormSection>
    </Card>
  )
}
