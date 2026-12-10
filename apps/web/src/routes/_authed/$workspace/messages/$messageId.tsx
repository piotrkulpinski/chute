import { useSuspenseQuery } from "@tanstack/react-query"
import { createFileRoute, Link } from "@tanstack/react-router"
import { CopyFact, FactList, FactsCard } from "@underpin/ui/facts-card"
import { RelativeTime } from "@underpin/ui/relative-time"
import { BackLink } from "@underpin/ui/section-header"
import type { ReactNode } from "react"
import { WorkspacePage } from "~/components/layout/workspace-page"
import { MessageBody } from "~/components/messages/message-body"
import { MessageStatusBadge } from "~/components/messages/message-status-badge"
import { MessageTimeline } from "~/components/messages/message-timeline"
import { rethrowNotFound } from "~/lib/api"
import { formatRecipient, formatSender } from "~/lib/mailboxes"
import { MESSAGE_STREAMS, messageQuery } from "~/lib/messages"
import { workspaceQuery, useWorkspace, useWorkspaceTitle } from "~/lib/workspaces"

export const Route = createFileRoute("/_authed/$workspace/messages/$messageId")({
  loader: async ({ params, context }) => {
    const workspace = await context.queryClient.ensureQueryData(workspaceQuery(params.workspace))

    await context.queryClient
      .ensureQueryData(messageQuery(workspace.id, params.messageId))
      .catch(rethrowNotFound)
  },
  component: MessagePage,
})

function MessagePage() {
  const { workspace: slug, messageId } = Route.useParams()
  const workspace = useWorkspace()
  const { data: message } = useSuspenseQuery(messageQuery(workspace.id, messageId))
  useWorkspaceTitle(message.subject)

  const facts: [string, ReactNode][] = [
    ["Status", <MessageStatusBadge key="status" status={message.status} />],
    ["Reason", message.statusReason],
    ["Stream", MESSAGE_STREAMS[message.stream]],
    ["From", formatSender(message.from)],
    ["To", formatRecipient(message)],
    ["Reply to", message.replyTo && formatSender(message.replyTo)],
    ["Template", message.templateKey],
    ["Dedupe key", message.dedupeKey && <CopyFact value={message.dedupeKey} />],
    ["SES message id", message.sesMessageId && <CopyFact value={message.sesMessageId} />],
    ["Attempts", message.attempts],
  ]

  return (
    <WorkspacePage
      back={
        <BackLink render={<Link to="/$workspace/messages" params={{ workspace: slug }} />}>
          Messages
        </BackLink>
      }
      title={message.subject}
      description={`To ${formatRecipient(message)}`}
    >
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex min-w-0 flex-col gap-5">
          <MessageTimeline message={message} />
          <MessageBody message={message} />
        </div>

        <div className="flex min-w-0 flex-col gap-5">
          <FactsCard title="Details" facts={facts} />
          <FactList
            variant="plain"
            facts={[
              ["ID", <CopyFact key="id" value={message.id} />],
              ["Created", <RelativeTime key="created" date={message.createdAt} reading="date" />],
              ["Updated", <RelativeTime key="updated" date={message.updatedAt} />],
            ]}
          />
        </div>
      </div>
    </WorkspacePage>
  )
}
