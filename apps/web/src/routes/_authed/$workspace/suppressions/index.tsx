import { keepPreviousData, useQuery, useSuspenseQuery } from "@tanstack/react-query"
import { createFileRoute, redirect } from "@tanstack/react-router"
import { Badge } from "@underpin/ui/badge"
import { Button } from "@underpin/ui/button"
import { createDataTableColumnHelper } from "@underpin/ui/data-table-state"
import { RouterPagedDataTable } from "@underpin/ui/router"
import { TableBadgeCell, TableCell, TableDateCell } from "@underpin/ui/table"
import { figureColumn } from "@underpin/ui/table-columns"
import { formatDateTime, formatNumber } from "@underpin/utils"
import { useMemo, useState } from "react"
import { WorkspacePage } from "~/components/layout/workspace-page"
import { RemoveSuppressionDialog } from "~/components/suppressions/remove-suppression-dialog"
import { SuppressionsToolbar } from "~/components/suppressions/suppressions-toolbar"
import { SuppressionsIcon } from "~/lib/icons"
import {
  SUPPRESSION_REASONS,
  SUPPRESSIONS_TABLE,
  type Suppression,
  suppressionsQuery,
  suppressionsSearchSchema,
} from "~/lib/suppressions"
import { useDocumentTitle } from "~/lib/title"
import { workspaceQuery } from "~/lib/workspaces"

const column = createDataTableColumnHelper<Suppression>()

/** The list's columns, the last one opening the removal of its row. */
function getColumns(onRemove: (suppression: Suppression) => void) {
  return column.columns([
    column.accessor("email", {
      header: "Address",
      cell: ({ row }) => <TableCell className="font-medium">{row.original.email}</TableCell>,
    }),
    column.accessor("reason", {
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
    column.accessor("workspaceId", {
      header: "Applies to",
      meta: { width: "10rem", priority: "medium" },
      cell: ({ row }) => (
        <TableCell className="text-muted-foreground">
          {row.original.workspaceId === null ? "Every workspace" : "This workspace"}
        </TableCell>
      ),
    }),
    column.accessor("createdAt", {
      header: "Suppressed",
      meta: { width: figureColumn("10rem"), priority: "medium" },
      cell: ({ row }) => <TableDateCell>{formatDateTime(row.original.createdAt)}</TableDateCell>,
    }),
    column.display({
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
  const { workspace: slug } = Route.useParams()
  const search = Route.useSearch()
  const { data: workspace } = useSuspenseQuery(workspaceQuery(slug))
  const [removing, setRemoving] = useState<Suppression | null>(null)
  const columns = useMemo(() => getColumns(setRemoving), [])
  useDocumentTitle(`Suppressions · ${workspace.name}`)

  const suppressions = useQuery({
    ...suppressionsQuery(workspace.id, search),
    placeholderData: keepPreviousData,
    select: ({ data, total }) => ({ items: data, total }),
  })

  return (
    <WorkspacePage
      title="Suppressions"
      description="Addresses this workspace never sends to. A hard bounce applies to every workspace."
    >
      <RouterPagedDataTable
        aria-label="Suppressed addresses"
        columns={columns}
        table={SUPPRESSIONS_TABLE}
        search={search}
        query={suppressions}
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
