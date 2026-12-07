import { keepPreviousData, useQuery, useSuspenseQuery } from "@tanstack/react-query"
import { createFileRoute, redirect, useRouter } from "@tanstack/react-router"
import { DataTableRowLink } from "@underpin/ui/data-table"
import { createDataTableColumnHelper } from "@underpin/ui/data-table-state"
import { RouterPagedDataTable } from "@underpin/ui/router"
import { TableBadgeCell, TableCell, TableDateCell, TableIdentityCell } from "@underpin/ui/table"
import { figureColumn } from "@underpin/ui/table-columns"
import { formatDateTime, formatNumber } from "@underpin/utils"
import { useState } from "react"
import { WorkspacePage } from "~/components/layout/workspace-page"
import { MessageStatusBadge } from "~/components/messages/message-status-badge"
import { MessagesToolbar } from "~/components/messages/messages-toolbar"
import { MessagesIcon } from "~/lib/icons"
import { formatRecipient } from "~/lib/mailboxes"
import {
  type Message,
  MESSAGE_STREAMS,
  MESSAGES_TABLE,
  messagesQuery,
  messagesSearchSchema,
} from "~/lib/messages"
import { useDocumentTitle } from "~/lib/title"
import { workspaceQuery } from "~/lib/workspaces"

const column = createDataTableColumnHelper<Message>()

const COLUMNS = column.columns([
  column.accessor("to", {
    header: "Recipient",
    cell: ({ row: { original: message } }) => (
      <TableIdentityCell
        title={<DataTableRowLink>{formatRecipient(message)}</DataTableRowLink>}
        detail={message.subject}
      />
    ),
  }),
  column.accessor("status", {
    header: "Status",
    meta: { width: "8.5rem" },
    cell: ({ row }) => (
      <TableBadgeCell>
        <MessageStatusBadge status={row.original.status} />
      </TableBadgeCell>
    ),
  }),
  column.accessor("stream", {
    header: "Stream",
    meta: { width: "8rem", priority: "low" },
    cell: ({ row }) => <TableCell>{MESSAGE_STREAMS[row.original.stream]}</TableCell>,
  }),
  column.accessor("templateKey", {
    header: "Template",
    meta: { width: "10rem", priority: "lowest" },
    cell: ({ row }) => <TableCell>{row.original.templateKey ?? "–"}</TableCell>,
  }),
  column.accessor("createdAt", {
    header: "Created",
    meta: { width: figureColumn("10rem"), priority: "medium" },
    cell: ({ row }) => <TableDateCell>{formatDateTime(row.original.createdAt)}</TableDateCell>,
  }),
])

export const Route = createFileRoute("/_authed/$workspace/messages/")({
  validateSearch: messagesSearchSchema,
  beforeLoad: ({ location, params, search }) => {
    if (MESSAGES_TABLE.hasUnreadablePage(location.search)) {
      throw redirect({
        to: "/$workspace/messages",
        params,
        search: { ...search, page: undefined },
        replace: true,
      })
    }
  },
  component: MessagesPage,
})

function MessagesPage() {
  const { workspace: slug } = Route.useParams()
  const search = Route.useSearch()
  const router = useRouter()
  const { data: workspace } = useSuspenseQuery(workspaceQuery(slug))
  // Fixed for the page's life, so "Last 7 days" names one window and the query key holds still.
  const [now] = useState(Date.now)
  useDocumentTitle(`Messages · ${workspace.name}`)

  const messages = useQuery({
    ...messagesQuery(workspace.id, search, now),
    placeholderData: keepPreviousData,
    select: ({ data, total }) => ({ items: data, total }),
  })

  return (
    <WorkspacePage
      title="Messages"
      description="Every email this workspace sent or tried to send, newest first."
    >
      <RouterPagedDataTable
        aria-label="Messages"
        columns={COLUMNS}
        table={MESSAGES_TABLE}
        search={search}
        query={messages}
        getRowId={message => message.id}
        getRowHref={message =>
          router.buildLocation({
            to: "/$workspace/messages/$messageId",
            params: { workspace: slug, messageId: message.id },
          }).href
        }
        size="identity"
        format={value => formatNumber(value)}
        empty={{
          icon: <MessagesIcon />,
          title: "No messages yet",
          description: "Messages show here once an app sends email through this workspace.",
        }}
        filtered={{
          title: "No message matches",
          hint: "Try part of an address, or a message id.",
          clearLabel: "Clear filters",
        }}
        toolbar={context => <MessagesToolbar {...context} />}
      />
    </WorkspacePage>
  )
}
