import { useMutation, useQueryClient } from "@tanstack/react-query"
import { Card } from "@underpin/ui/card"
import { Form } from "@underpin/ui/form"
import { FormSection } from "@underpin/ui/form-section"
import { toast } from "sonner"
import { orpc } from "~/lib/api"
import { submit, useAppForm } from "~/lib/forms"
import {
  invalidateWorkspaces,
  marketingSchema,
  transactionalSenderSchema,
  type Workspace,
} from "~/lib/workspaces"

interface SendingSectionProps {
  workspace: Workspace
}

function useUpdateWorkspace() {
  const queryClient = useQueryClient()

  return useMutation(
    orpc.workspaces.update.mutationOptions({
      onSuccess: () => invalidateWorkspaces(queryClient),
    }),
  )
}

function useUpdateSenders() {
  const queryClient = useQueryClient()

  return useMutation(
    orpc.workspaces.updateSenders.mutationOptions({
      onSuccess: () => invalidateWorkspaces(queryClient),
    }),
  )
}

/** "Transactional email" in a workspace's sending settings: the sender of its app's email. */
export function TransactionalSection({ workspace }: SendingSectionProps) {
  const update = useUpdateSenders()

  const form = useAppForm({
    defaultValues: {
      transactionalFrom: workspace.transactionalFrom ?? "",
      transactionalReplyTo: workspace.transactionalReplyTo ?? "",
    },
    validators: { onDynamic: transactionalSenderSchema },
    onSubmit: async ({ value, formApi }) => {
      const parsed = transactionalSenderSchema.parse(value)
      const saved = await submit(formApi, () =>
        update.mutateAsync({ workspace: workspace.id, ...parsed }),
      )
      if (!saved) return

      toast.success("Transactional sender saved")
      formApi.reset({
        transactionalFrom: saved.transactionalFrom ?? "",
        transactionalReplyTo: saved.transactionalReplyTo ?? "",
      })
    },
  })

  return (
    <Card>
      <FormSection
        render={<Form form={form} />}
        title="Transactional email"
        description="Sign-in links, receipts and confirmations, sent through the transactional SES account."
        footer={<form.SaveChangesButton />}
      >
        <form.AppField name="transactionalFrom">
          {field => (
            <field.TextField
              layout="rows"
              label="From"
              description="Used when a send names no sender. A send may name another address on this domain."
              placeholder="Example <hello@example.com>"
              maxLength={320}
            />
          )}
        </form.AppField>

        <form.AppField name="transactionalReplyTo">
          {field => (
            <field.TextField
              layout="rows"
              label="Reply-to"
              description="Where replies go. Leave it empty to send them to the From address."
              placeholder="support@example.com"
              maxLength={320}
            />
          )}
        </form.AppField>
      </FormSection>
    </Card>
  )
}

/**
 * "Marketing email" in a workspace's sending settings: the sender of its broadcasts, and the
 * domain their pages and links live on.
 */
export function MarketingSection({ workspace }: SendingSectionProps) {
  const updateSenders = useUpdateSenders()
  const updateWorkspace = useUpdateWorkspace()

  const form = useAppForm({
    defaultValues: {
      marketingFrom: workspace.marketingFrom ?? "",
      marketingReplyTo: workspace.marketingReplyTo ?? "",
      marketingDomain: workspace.marketingDomain ?? "",
    },
    validators: { onDynamic: marketingSchema },
    onSubmit: async ({ value, formApi }) => {
      const { marketingDomain, ...senders } = marketingSchema.parse(value)
      // The domain first: a taken one stops the save before the sender changes.
      const saved = await submit(
        formApi,
        async () => {
          await updateWorkspace.mutateAsync({ workspace: workspace.id, marketingDomain })
          return await updateSenders.mutateAsync({ workspace: workspace.id, ...senders })
        },
        { conflictField: "marketingDomain" },
      )
      if (!saved) return

      toast.success("Marketing email saved")
      formApi.reset({
        marketingFrom: saved.marketingFrom ?? "",
        marketingReplyTo: saved.marketingReplyTo ?? "",
        marketingDomain: saved.marketingDomain ?? "",
      })
    },
  })

  return (
    <Card>
      <FormSection
        render={<Form form={form} />}
        title="Marketing email"
        description="Newsletters and broadcasts, sent through the marketing SES account, so their reputation never affects transactional email."
        footer={<form.SaveChangesButton />}
      >
        <form.AppField name="marketingFrom">
          {field => (
            <field.TextField
              layout="rows"
              label="From"
              description="An address on a domain the marketing account verified."
              placeholder="Example News <news@news.example.com>"
              maxLength={320}
            />
          )}
        </form.AppField>

        <form.AppField name="marketingReplyTo">
          {field => (
            <field.TextField
              layout="rows"
              label="Reply-to"
              description="Where replies go. Leave it empty to send them to the From address."
              placeholder="hello@example.com"
              maxLength={320}
            />
          )}
        </form.AppField>

        <form.AppField name="marketingDomain">
          {field => (
            <field.TextField
              layout="rows"
              label="Marketing domain"
              description="A host pointed at Chute, such as news.example.com. It serves the unsubscribe and preferences pages, the web version and link redirects of marketing email. A new domain breaks the links in every marketing email sent before."
              placeholder="news.example.com"
              maxLength={253}
            />
          )}
        </form.AppField>
      </FormSection>
    </Card>
  )
}
