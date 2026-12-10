import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query"
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router"
import { Button } from "@underpin/ui/button"
import { ConfirmItemDialog } from "@underpin/ui/confirm-dialog"
import { CopyFact, FactList, FactsCard } from "@underpin/ui/facts-card"
import { RelativeTime } from "@underpin/ui/relative-time"
import { BackLink } from "@underpin/ui/section-header"
import { type ReactNode, useState } from "react"
import { toast } from "sonner"
import { ContactMessages } from "~/components/contacts/contact-messages"
import { ContactStatusBadge } from "~/components/contacts/contact-status-badge"
import { ContactSubscriptions } from "~/components/contacts/contact-subscriptions"
import { WorkspacePage } from "~/components/layout/workspace-page"
import { orpc, rethrowNotFound } from "~/lib/api"
import { contactPropertiesQuery } from "~/lib/contact-properties"
import {
  type Contact,
  contactQuery,
  formatContactName,
  formatPropertyValue,
  invalidateContacts,
} from "~/lib/contacts"
import { DeleteIcon } from "~/lib/icons"
import { toastError } from "~/lib/toast"
import { workspaceQuery, useWorkspace, useWorkspaceTitle } from "~/lib/workspaces"

export const Route = createFileRoute("/_authed/$workspace/contacts/$contactId")({
  loader: async ({ params, context }) => {
    const workspace = await context.queryClient.ensureQueryData(workspaceQuery(params.workspace))

    await context.queryClient
      .ensureQueryData(contactQuery(workspace.id, params.contactId))
      .catch(rethrowNotFound)
  },
  component: ContactPage,
})

function ContactPage() {
  const { workspace: slug, contactId } = Route.useParams()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const workspace = useWorkspace()
  const { data: contact } = useSuspenseQuery(contactQuery(workspace.id, contactId))
  const properties = useQuery(contactPropertiesQuery(workspace.id))
  const [pendingDelete, setPendingDelete] = useState<Contact | null>(null)
  const name = formatContactName(contact)
  useWorkspaceTitle(contact.email)

  const remove = useMutation(
    orpc.contacts.delete.mutationOptions({
      onSuccess: async () => {
        toast.success("Contact deleted")
        await navigate({ to: "/$workspace/contacts", params: { workspace: slug } })
        await invalidateContacts(queryClient)
      },
      onError: toastError,
    }),
  )

  const facts: [string, ReactNode][] = [
    ["Status", <ContactStatusBadge key="status" status={contact.status} />],
    ["Email", contact.email],
    ["Name", name],
    ["Source", contact.source],
    ["Last click", contact.lastClickedAt && <RelativeTime date={contact.lastClickedAt} />],
  ]

  const propertyFacts: [string, ReactNode][] = (properties.data ?? []).map(property => [
    property.label,
    formatPropertyValue(contact.properties[property.name], property.type),
  ])

  return (
    <WorkspacePage
      back={
        <BackLink render={<Link to="/$workspace/contacts" params={{ workspace: slug }} />}>
          Contacts
        </BackLink>
      }
      title={contact.email}
      description={name ?? "No name given"}
      actions={
        <Button
          variant="secondary"
          prefix={<DeleteIcon />}
          onClick={() => setPendingDelete(contact)}
        >
          Delete…
        </Button>
      }
    >
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex min-w-0 flex-col gap-5">
          <FactsCard
            title="Properties"
            description={
              propertyFacts.length === 0
                ? "This workspace has no contact properties. Add them in Settings."
                : undefined
            }
            facts={propertyFacts}
          />
          <ContactMessages workspace={workspace} contact={contact} />
        </div>

        <div className="flex min-w-0 flex-col gap-5">
          <FactsCard title="Details" facts={facts} />
          <ContactSubscriptions workspace={workspace} contact={contact} />
          <FactList
            variant="plain"
            facts={[
              ["ID", <CopyFact key="id" value={contact.id} />],
              ["Created", <RelativeTime key="created" date={contact.createdAt} reading="date" />],
              ["Updated", <RelativeTime key="updated" date={contact.updatedAt} />],
            ]}
          />
        </div>
      </div>

      <ConfirmItemDialog
        item={pendingDelete}
        title="Delete this contact?"
        description={item =>
          `${item.email} and its properties are removed. The emails sent to it stay in the messages log.`
        }
        action="Delete contact"
        onClose={() => setPendingDelete(null)}
        onConfirm={item => remove.mutateAsync({ workspace: workspace.id, contact: item.id })}
      />
    </WorkspacePage>
  )
}
