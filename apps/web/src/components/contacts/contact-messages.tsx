import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { Card, CardHeader, CardPanel } from "@underpin/ui/card"
import { EmptyState } from "@underpin/ui/empty-state"
import { ErrorState } from "@underpin/ui/error-state"
import { SettingsListRow } from "@underpin/ui/settings-list"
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
    <Card aria-busy={messages.isLoading}>
      <CardHeader
        size="panel"
        title="Messages"
        description={
          total > shown
            ? `The latest ${shown} of ${formatNumber(total)}.`
            : "Every email sent to this address."
        }
      />

      {messages.isLoading && (
        <CardPanel>
          <Skeleton className="h-24 w-full" />
        </CardPanel>
      )}
      {messages.error && !messages.data && (
        <ErrorState className="border-t" onRetry={() => messages.refetch()} />
      )}
      {messages.data?.data.length === 0 && (
        <EmptyState
          className="border-t"
          size="sm"
          icon={<MessagesIcon />}
          title="No messages yet"
          description="Emails sent to this address show here."
        />
      )}

      {shown > 0 && (
        <CardPanel render={<ol />} className="divide-y py-0">
          {messages.data?.data.map(message => (
            <li key={message.id}>
              <SettingsListRow
                name={
                  <Link
                    to="/$workspace/messages/$messageId"
                    params={{ workspace: workspace.slug, messageId: message.id }}
                    className="hover:underline"
                  >
                    {message.subject}
                  </Link>
                }
                badges={<MessageStatusBadge status={message.status} />}
                detail={
                  <time dateTime={message.createdAt.toISOString()} className="tabular-nums">
                    {formatDateTime(message.createdAt)}
                  </time>
                }
              />
            </li>
          ))}
        </CardPanel>
      )}
    </Card>
  )
}
