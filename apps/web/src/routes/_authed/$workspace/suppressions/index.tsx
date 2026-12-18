import { useQuery } from "@tanstack/react-query"
import { createFileRoute, redirect } from "@tanstack/react-router"
import { Badge } from "@underpin/ui/badge"
import { Button } from "@underpin/ui/button"
import { createDataTableColumnHelper } from "@underpin/ui/data-table-state"
import { useDataTableCountLabel } from "@underpin/ui/paged-data-table"
import { RouterPagedDataTable } from "@underpin/ui/router"
import { TableBadgeCell, TableCell } from "@underpin/ui/table"
import { formatNumber } from "@underpin/utils"
import { useMemo, useState } from "react"
import { WorkspacePage } from "~/components/layout/workspace-page"
import { RemoveSuppressionDialog } from "~/components/suppressions/remove-suppression-dialog"
import { SuppressionsToolbar } from "~/components/suppressions/suppressions-toolbar"
import { TableTimeCell } from "~/components/table-time-cell"
import { SuppressionsIcon } from "~/lib/icons"
import {
  SUPPRESSION_REASONS,
  SUPPRESSIONS_TABLE,
  type Suppression,
  suppressionsQuery,
  suppressionsSearchSchema,
} from "~/lib/suppressions"
import { TABLE_TIME_WIDTH } from "~/lib/table-time"
import { useWorkspace, useWorkspaceTitle } from "~/lib/workspaces"

const COLUMN = createDataTableColumnHelper<Suppression>()

function getColumns(onRemove: (suppression: Suppression) => void) {
  return COLUMN.columns([
    COLUMN.accessor("email", {
      header: "Address",
      cell: ({ row }) => <TableCell className="font-medium">{row.original.email}</TableCell>,
    }),
    COLUMN.accessor("reason", {
      header: "Reason",
      meta: { width: "10rem" },
      cell: ({ row }) => (
        <TableBadgeCell>
          <Badge variant="outline" size="sm">
            {SUPPRESSION_REASONS[row.original.reason]}
          </Badge>
        </TableBadgeCell>
      ),
    }),
    COLUMN.accessor("workspaceId", {
      header: "Applies to",
      meta: { width: "10rem", priority: "medium" },
      cell: ({ row }) => (
        <TableCell className="text-muted-foreground">
          {row.original.workspaceId === null ? "Every workspace" : "This workspace"}
        </TableCell>
      ),
    }),
    COLUMN.accessor("createdAt", {
      header: "Suppressed",
      meta: { width: TABLE_TIME_WIDTH, priority: "medium" },
      cell: ({ row }) => <TableTimeCell date={row.original.createdAt} />,
    }),
    COLUMN.display({
      id: "remove",
      header: () => <span className="sr-only">Actions</span>,
      meta: { width: "7rem", align: "end" },
      cell: ({ row }) => (
        <TableCell align="end">
          <Button
            variant="secondary"
            size="sm"
            aria-label={`Remove suppression: ${row.original.email}`}
            onClick={() => onRemove(row.original)}
          >
            Remove…
          </Button>
        </TableCell>
      ),
    }),
  ])
}

export const Route = createFileRoute("/_authed/$workspace/suppressions/")({
  validateSearch: suppressionsSearchSchema,
  beforeLoad: ({ location, params, search }) => {
    if (SUPPRESSIONS_TABLE.hasUnreadablePage(location.search)) {
      throw redirect({
        to: "/$workspace/suppressions",
        params,
        search: { ...search, page: undefined },
        replace: true,
      })
    }
  },
  component: SuppressionsPage,
})

function SuppressionsPage() {
  const search = Route.useSearch()
  const workspace = useWorkspace()
  const [removing, setRemoving] = useState<Suppression | null>(null)
  const columns = useMemo(() => getColumns(setRemoving), [])
  useWorkspaceTitle("Suppressions")

  const suppressions = useQuery(suppressionsQuery(workspace.id, search))
  const tableProps = { table: SUPPRESSIONS_TABLE, search, query: suppressions }
  const count = useDataTableCountLabel({
    ...tableProps,
    scope: [Route.id, workspace.id],
    getCount: data => data.total,
  })

  return (
    <WorkspacePage
      title="Suppressions"
      count={count}
      description="Addresses this workspace never sends to. A hard bounce applies to every workspace."
    >
      <RouterPagedDataTable
        aria-label="Suppressed addresses"
        columns={columns}
        {...tableProps}
        getRowId={suppression => suppression.id}
        format={value => formatNumber(value)}
        empty={{
          icon: <SuppressionsIcon />,
          title: "No suppressed addresses",
          description: "An address shows here after a hard bounce or a spam complaint.",
        }}
        filtered={{
          title: "No address matches",
          hint: "Try part of the address.",
          clearLabel: "Clear filters",
        }}
        toolbar={context => <SuppressionsToolbar {...context} />}
      />

      <RemoveSuppressionDialog
        workspace={workspace.id}
        suppression={removing}
        onClose={() => setRemoving(null)}
      />
    </WorkspacePage>
  )
}
