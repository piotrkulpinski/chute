import { useQuery } from "@tanstack/react-query"
import { createFileRoute, Link, redirect, useRouter } from "@tanstack/react-router"
import { Button } from "@underpin/ui/button"
import { DataTableRowLink } from "@underpin/ui/data-table"
import { createDataTableColumnHelper } from "@underpin/ui/data-table-state"
import { PlusIcon } from "@underpin/ui/icons"
import { useDataTableCountLabel } from "@underpin/ui/paged-data-table"
import { RouterPagedDataTable } from "@underpin/ui/router"
import { TableBadgeCell, TableCell, TableIdentityCell } from "@underpin/ui/table"
import { figureColumn } from "@underpin/ui/table-columns"
import { formatNumber } from "@underpin/utils"
import { BroadcastStatusBadge } from "~/components/broadcasts/broadcast-status-badge"
import { BroadcastsToolbar } from "~/components/broadcasts/broadcasts-toolbar"
import { WorkspacePage } from "~/components/layout/workspace-page"
import { TableTimeCell } from "~/components/table-time-cell"
import {
  type BroadcastSummary,
  BROADCAST_VIEW_STATUSES,
  BROADCASTS_TABLE,
  broadcastsQuery,
  broadcastsSearchSchema,
  formatSendTime,
} from "~/lib/broadcasts"
import { BroadcastsIcon } from "~/lib/icons"
import { TABLE_TIME_WIDTH } from "~/lib/table-time"
import { useWorkspace, useWorkspaceTitle } from "~/lib/workspaces"

const COLUMN = createDataTableColumnHelper<BroadcastSummary>()

const COLUMNS = COLUMN.columns([
  COLUMN.accessor("subject", {
    header: "Subject",
    cell: ({ row: { original: broadcast } }) => (
      <TableIdentityCell
        title={<DataTableRowLink>{broadcast.subject}</DataTableRowLink>}
        detail={broadcast.topic?.name ?? "No topic yet"}
      />
    ),
  }),
  COLUMN.accessor("status", {
    header: "Status",
    meta: { width: "11rem" },
    cell: ({ row }) => (
      <TableBadgeCell>
        <BroadcastStatusBadge status={row.original.status} />
      </TableBadgeCell>
    ),
  }),
  COLUMN.accessor("scheduledAt", {
    header: "Sends",
    meta: { width: figureColumn("10rem"), priority: "medium" },
    cell: ({ row }) => <TableCell>{formatSendTime(row.original)}</TableCell>,
  }),
  COLUMN.accessor("updatedAt", {
    header: "Updated",
    meta: { width: TABLE_TIME_WIDTH, priority: "low" },
    cell: ({ row }) => <TableTimeCell linked date={row.original.updatedAt} />,
  }),
])

export const Route = createFileRoute("/_authed/$workspace/broadcasts/")({
  validateSearch: broadcastsSearchSchema,
  beforeLoad: ({ location, params, search }) => {
    if (search.view || BROADCASTS_TABLE.hasUnreadablePage(location.search)) {
      throw redirect({
        to: "/$workspace/broadcasts",
        params,
        search: {
          ...search,
          view: undefined,
          status: search.status ?? (search.view && BROADCAST_VIEW_STATUSES[search.view]),
        },
        replace: true,
      })
    }
  },
  component: BroadcastsPage,
})

function BroadcastsPage() {
  const { workspace: slug } = Route.useParams()
  const search = Route.useSearch()
  const router = useRouter()
  const workspace = useWorkspace()
  useWorkspaceTitle("Broadcasts")

  const broadcasts = useQuery(broadcastsQuery(workspace.id, search))
  const tableProps = { table: BROADCASTS_TABLE, search, query: broadcasts }
  const count = useDataTableCountLabel({
    ...tableProps,
    scope: [Route.id, workspace.id],
    getCount: data => data.total,
  })

  return (
    <WorkspacePage
      title="Broadcasts"
      count={count}
      description="Newsletters to a topic's subscribers. Each one sends only after a person approves it."
      actions={
        <Button
          prefix={<PlusIcon />}
          render={<Link to="/$workspace/broadcasts/new" params={{ workspace: slug }} />}
        >
          New broadcast
        </Button>
      }
    >
      <RouterPagedDataTable
        aria-label="Broadcasts"
        columns={COLUMNS}
        {...tableProps}
        toolbar={context => <BroadcastsToolbar {...context} />}
        getRowId={broadcast => broadcast.id}
        getRowHref={broadcast =>
          router.buildLocation({
            to: "/$workspace/broadcasts/$broadcastId",
            params: { workspace: slug, broadcastId: broadcast.id },
          }).href
        }
        size="identity"
        format={value => formatNumber(value)}
        empty={{
          icon: <BroadcastsIcon />,
          title: "No broadcasts yet",
          description: "Draft one here, or let an agent draft one through the API.",
        }}
        filtered={{
          title: "No broadcasts match",
          clearLabel: "Clear filters",
        }}
      />
    </WorkspacePage>
  )
}
