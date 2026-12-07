import { keepPreviousData, useQuery, useSuspenseQuery } from "@tanstack/react-query"
import { createFileRoute, Link, redirect, useNavigate, useRouter } from "@tanstack/react-router"
import { Button } from "@underpin/ui/button"
import { DataTableRowLink } from "@underpin/ui/data-table"
import { createDataTableColumnHelper } from "@underpin/ui/data-table-state"
import { RouterPagedDataTable } from "@underpin/ui/router"
import { TableBadgeCell, TableCell, TableDateCell, TableIdentityCell } from "@underpin/ui/table"
import { figureColumn } from "@underpin/ui/table-columns"
import { ViewPicker } from "@underpin/ui/view-picker"
import { formatDateTime, formatNumber } from "@underpin/utils"
import { BroadcastStatusBadge } from "~/components/broadcasts/broadcast-status-badge"
import { WorkspacePage } from "~/components/layout/workspace-page"
import {
  type BroadcastSummary,
  type BroadcastView,
  BROADCASTS_TABLE,
  broadcastsQuery,
  broadcastsSearchSchema,
  formatSendTime,
  VIEW_OPTIONS,
} from "~/lib/broadcasts"
import { BroadcastsIcon, PlusIcon } from "~/lib/icons"
import { useDocumentTitle } from "~/lib/title"
import { workspaceQuery } from "~/lib/workspaces"

const column = createDataTableColumnHelper<BroadcastSummary>()

const COLUMNS = column.columns([
  column.accessor("subject", {
    header: "Subject",
    cell: ({ row: { original: broadcast } }) => (
      <TableIdentityCell
        title={<DataTableRowLink>{broadcast.subject}</DataTableRowLink>}
        detail={broadcast.topic?.name ?? "No topic yet"}
      />
    ),
  }),
  column.accessor("status", {
    header: "Status",
    meta: { width: "11rem" },
    cell: ({ row }) => (
      <TableBadgeCell>
        <BroadcastStatusBadge status={row.original.status} />
      </TableBadgeCell>
    ),
  }),
  column.accessor("scheduledAt", {
    header: "Sends",
    meta: { width: figureColumn("10rem"), priority: "medium" },
    cell: ({ row }) => <TableCell>{formatSendTime(row.original)}</TableCell>,
  }),
  column.accessor("updatedAt", {
    header: "Updated",
    meta: { width: figureColumn("10rem"), priority: "low" },
    cell: ({ row }) => <TableDateCell>{formatDateTime(row.original.updatedAt)}</TableDateCell>,
  }),
])

export const Route = createFileRoute("/_authed/$workspace/broadcasts/")({
  validateSearch: broadcastsSearchSchema,
  beforeLoad: ({ location, params, search }) => {
    if (BROADCASTS_TABLE.hasUnreadablePage(location.search)) {
      throw redirect({
        to: "/$workspace/broadcasts",
        params,
        search: { ...search, page: undefined },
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
  const navigate = useNavigate({ from: Route.fullPath })
  const { data: workspace } = useSuspenseQuery(workspaceQuery(slug))
  useDocumentTitle(`Broadcasts · ${workspace.name}`)

  const broadcasts = useQuery({
    ...broadcastsQuery(workspace.id, search),
    placeholderData: keepPreviousData,
    select: ({ data, total }) => ({ items: data, total }),
  })

  return (
    <WorkspacePage
      title="Broadcasts"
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
      <ViewPicker<BroadcastView>
        aria-label="Show"
        value={search.view ?? "all"}
        defaultValue="all"
        options={VIEW_OPTIONS}
        onChange={view => void navigate({ search: { view, page: undefined } })}
        className="self-start"
      />

      <RouterPagedDataTable
        aria-label="Broadcasts"
        columns={COLUMNS}
        table={BROADCASTS_TABLE}
        search={search}
        query={broadcasts}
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
          title: "No broadcast in this view",
          hint: "Pick another view above.",
          clearLabel: "Show all",
        }}
      />
    </WorkspacePage>
  )
}
