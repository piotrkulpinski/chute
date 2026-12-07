import { ORPCError } from "@orpc/client"
import { useSuspenseQuery } from "@tanstack/react-query"
import { createFileRoute, Link, notFound } from "@tanstack/react-router"
import { CopyFact, FactsCard } from "@underpin/ui/facts-card"
import { BackLink } from "@underpin/ui/section-header"
import type { ReactNode } from "react"
import { WorkspacePage } from "~/components/layout/workspace-page"
import { MessageBody } from "~/components/messages/message-body"
import { MessageStatusBadge } from "~/components/messages/message-status-badge"
import { MessageTimeline } from "~/components/messages/message-timeline"
import { formatRecipient, formatSender } from "~/lib/mailboxes"
import { MESSAGE_STREAMS, messageQuery } from "~/lib/messages"
import { useDocumentTitle } from "~/lib/title"
import { workspaceQuery } from "~/lib/workspaces"

export const Route = createFileRoute("/_authed/$workspace/messages/$messageId")({
  loader: async ({ params, context }) => {
    const workspace = await context.queryClient.ensureQueryData(workspaceQuery(params.workspace))

    try {
      await context.queryClient.ensureQueryData(messageQuery(workspace.id, params.messageId))
    } catch (error) {
      if (error instanceof ORPCError && error.code === "NOT_FOUND") throw notFound()
      throw error
    }
  },
  component: MessagePage,
})

function MessagePage() {
  const { workspace: slug, messageId } = Route.useParams()
  const { data: workspace } = useSuspenseQuery(workspaceQuery(slug))
  const { data: message } = useSuspenseQuery(messageQuery(workspace.id, messageId))
  useDocumentTitle(`${message.subject} · ${workspace.name}`)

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

        <FactsCard title="Details" facts={facts} record={message} />
      </div>
    </WorkspacePage>
  )
}
