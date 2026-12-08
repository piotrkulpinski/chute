import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { Card, CardHeader } from "@underpin/ui/card"
import { EmptyState } from "@underpin/ui/empty-state"
import { ErrorState } from "@underpin/ui/error-state"
import { Skeleton } from "@underpin/ui/skeleton"
import { formatDateTime, formatNumber } from "@underpin/utils"
import { MessageStatusBadge } from "~/components/messages/message-status-badge"
import { type Contact, contactMessagesQuery } from "~/lib/contacts"
import { MessagesIcon } from "~/lib/icons"
import type { Workspace } from "~/lib/workspaces"

interface ContactMessagesProps {
  workspace: Pick<Workspace, "id" | "slug">
  contact: Contact
}

/** The emails sent to the contact's address, newest first, each linking to its own page. */
export function ContactMessages({ workspace, contact }: ContactMessagesProps) {
  const messages = useQuery(contactMessagesQuery(workspace.id, contact.email))
  const total = messages.data?.total ?? 0
  const shown = messages.data?.data.length ?? 0

  return (
    <Card>
      <CardHeader
        size="panel"
        title="Messages"
        description={
          total > shown
            ? `The latest ${shown} of ${formatNumber(total)}.`
            : "Every email sent to this address."
        }
        className="px-5 pt-4"
      />

      <div className="px-5 pt-2 pb-4" aria-busy={messages.isLoading ? true : undefined}>
        {messages.isLoading && <Skeleton className="h-24 w-full" />}
        {messages.error && !messages.data && <ErrorState onRetry={() => messages.refetch()} />}
        {messages.data?.data.length === 0 && (
          <EmptyState
            size="sm"
            icon={<MessagesIcon />}
            title="No messages yet"
            description="Emails sent to this address show here."
          />
        )}

        {shown > 0 && (
          <ol className="flex flex-col">
            {messages.data?.data.map(message => (
              <li
                key={message.id}
                className="flex items-center justify-between gap-4 border-t py-3 first:border-t-0"
              >
                <div className="flex min-w-0 flex-col gap-1">
                  <Link
                    to="/$workspace/messages/$messageId"
                    params={{ workspace: workspace.slug, messageId: message.id }}
                    className="truncate font-medium text-sm hover:underline"
                  >
                    {message.subject}
                  </Link>
                  <MessageStatusBadge status={message.status} />
                </div>
                <time
                  dateTime={message.createdAt.toISOString()}
                  className="shrink-0 text-ink-muted text-xs tabular-nums"
                >
                  {formatDateTime(message.createdAt)}
                </time>
              </li>
            ))}
          </ol>
        )}
      </div>
    </Card>
  )
}
