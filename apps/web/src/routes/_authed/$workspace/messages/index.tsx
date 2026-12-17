import { useQuery } from "@tanstack/react-query"
import { createFileRoute, redirect, useRouter } from "@tanstack/react-router"
import { DataTableRowLink } from "@underpin/ui/data-table"
import { createDataTableColumnHelper } from "@underpin/ui/data-table-state"
import { useDataTableCountLabel } from "@underpin/ui/paged-data-table"
import { RouterPagedDataTable } from "@underpin/ui/router"
import { TableBadgeCell, TableCell, TableIdentityCell } from "@underpin/ui/table"
import { formatNumber } from "@underpin/utils"
import { useState } from "react"
import { WorkspacePage } from "~/components/layout/workspace-page"
import { MessageStatusBadge } from "~/components/messages/message-status-badge"
import { MessagesToolbar } from "~/components/messages/messages-toolbar"
import { TableTimeCell } from "~/components/table-time-cell"
import { MessagesIcon } from "~/lib/icons"
import { formatRecipient } from "~/lib/mailboxes"
import {
  type Message,
  MESSAGE_STREAMS,
  MESSAGES_TABLE,
  messagesQuery,
  messagesSearchSchema,
} from "~/lib/messages"
import { TABLE_TIME_WIDTH } from "~/lib/table-time"
import { useWorkspace, useWorkspaceTitle } from "~/lib/workspaces"

const COLUMN = createDataTableColumnHelper<Message>()

const COLUMNS = COLUMN.columns([
  COLUMN.accessor("to", {
    header: "Recipient",
    cell: ({ row: { original: message } }) => (
      <TableIdentityCell
        title={<DataTableRowLink>{formatRecipient(message)}</DataTableRowLink>}
        detail={message.subject}
      />
    ),
  }),
  COLUMN.accessor("status", {
    header: "Status",
    meta: { width: "8.5rem" },
    cell: ({ row }) => (
      <TableBadgeCell>
        <MessageStatusBadge status={row.original.status} />
      </TableBadgeCell>
    ),
  }),
  COLUMN.accessor("stream", {
    header: "Stream",
    meta: { width: "8rem", priority: "low" },
    cell: ({ row }) => <TableCell>{MESSAGE_STREAMS[row.original.stream]}</TableCell>,
  }),
  COLUMN.accessor("templateKey", {
    header: "Template",
    meta: { width: "10rem", priority: "lowest" },
    cell: ({ row }) => <TableCell>{row.original.templateKey ?? "–"}</TableCell>,
  }),
  COLUMN.accessor("createdAt", {
    header: "Created",
    meta: { width: TABLE_TIME_WIDTH, priority: "medium" },
    cell: ({ row }) => <TableTimeCell linked date={row.original.createdAt} />,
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
  const workspace = useWorkspace()
  // Fixed for the page's life, so "Last 7 days" names one window and the query key holds still.
  const [now] = useState(Date.now)
  useWorkspaceTitle("Messages")

  const messages = useQuery(messagesQuery(workspace.id, search, now))
  const tableProps = { table: MESSAGES_TABLE, search, query: messages }
  const count = useDataTableCountLabel({
    ...tableProps,
    scope: [Route.id, workspace.id],
    getCount: data => data.total,
  })

  return (
    <WorkspacePage
      title="Messages"
      count={count}
      description="Every email this workspace sent or tried to send, newest first."
    >
      <RouterPagedDataTable
        aria-label="Messages"
        columns={COLUMNS}
        {...tableProps}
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
