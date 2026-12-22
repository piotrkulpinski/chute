import { ORPCError } from "@orpc/client"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { createFileRoute, Link, redirect, useRouter } from "@tanstack/react-router"
import { Badge } from "@underpin/ui/badge"
import { Button } from "@underpin/ui/button"
import { ConfirmItemDialog } from "@underpin/ui/confirm-dialog"
import { createDataTableActionsColumn, DataTableRowLink } from "@underpin/ui/data-table"
import { createDataTableColumnHelper } from "@underpin/ui/data-table-state"
import { DeleteIcon, PlusIcon } from "@underpin/ui/icons"
import { ActionsMenu, MenuItem } from "@underpin/ui/menu"
import { useDataTableCountLabel } from "@underpin/ui/paged-data-table"
import { RouterPagedDataTable } from "@underpin/ui/router"
import { Skeleton } from "@underpin/ui/skeleton"
import { TableCell, TableIdentityCell, TableNumberCell } from "@underpin/ui/table"
import { figureColumn } from "@underpin/ui/table-columns"
import { TableToolbar } from "@underpin/ui/table-toolbar"
import { formatNumber } from "@underpin/utils"
import { useMemo, useState } from "react"
import { toast } from "sonner"
import { WorkspacePage } from "~/components/layout/workspace-page"
import { TableSearch } from "~/components/table-search"
import { TableTimeCell } from "~/components/table-time-cell"
import { orpc } from "~/lib/api"
import { SegmentsIcon } from "~/lib/icons"
import {
  formatConditionCount,
  formatSegmentScope,
  invalidateSegments,
  type Segment,
  segmentCountQuery,
  SEGMENTS_TABLE,
  segmentsQuery,
} from "~/lib/segments"
import { TABLE_TIME_WIDTH } from "~/lib/table-time"
import { toastError } from "~/lib/toast"
import { useWorkspace, useWorkspaceTitle } from "~/lib/workspaces"

const COLUMN = createDataTableColumnHelper<Segment>()

interface SegmentCountProps {
  segment: Segment
}

function SegmentCount({ segment }: SegmentCountProps) {
  const count = useQuery({ ...segmentCountQuery(segment.workspaceId, segment.id), retry: false })

  if (count.isError) {
    if (!(count.error instanceof ORPCError) || count.error.code !== "CONFLICT") return "Unavailable"
    return (
      <Badge variant="outline" size="sm" tone="danger">
        Needs a fix
      </Badge>
    )
  }
  if (count.isPending) return <Skeleton className="h-4 w-10" />

  return formatNumber(count.data.count)
}

function getColumns(onDelete: (segment: Segment) => void) {
  return COLUMN.columns([
    COLUMN.accessor("name", {
      header: "Segment",
      cell: ({ row: { original: segment } }) => (
        <TableIdentityCell
          title={<DataTableRowLink>{segment.name}</DataTableRowLink>}
          detail={[segment.description, formatSegmentScope(segment)].filter(Boolean).join(" · ")}
        />
      ),
    }),
    COLUMN.accessor("filter", {
      header: "Conditions",
      meta: { width: "10rem", priority: "medium" },
      cell: ({ row }) => <TableCell>{formatConditionCount(row.original.filter)}</TableCell>,
    }),
    COLUMN.display({
      id: "contacts",
      header: "Contacts",
      meta: { width: figureColumn("6rem"), align: "end" },
      cell: ({ row }) => (
        <TableNumberCell>
          <SegmentCount segment={row.original} />
        </TableNumberCell>
      ),
    }),
    COLUMN.accessor("updatedAt", {
      header: "Updated",
      meta: { width: TABLE_TIME_WIDTH, priority: "low" },
      cell: ({ row }) => <TableTimeCell linked date={row.original.updatedAt} />,
    }),
    createDataTableActionsColumn<Segment>(segment => (
      <ActionsMenu label={`Actions for ${segment.name}`}>
        <MenuItem danger onClick={() => onDelete(segment)}>
          <DeleteIcon />
          Delete…
        </MenuItem>
      </ActionsMenu>
    )),
  ])
}

export const Route = createFileRoute("/_authed/$workspace/segments/")({
  validateSearch: SEGMENTS_TABLE.schema,
  beforeLoad: ({ location, params, search }) => {
    if (SEGMENTS_TABLE.hasUnreadablePage(location.search)) {
      throw redirect({
        to: "/$workspace/segments",
        params,
        search: { ...search, page: undefined },
        replace: true,
      })
    }
  },
  component: SegmentsPage,
})

function SegmentsPage() {
  const { workspace: slug } = Route.useParams()
  const search = Route.useSearch()
  const router = useRouter()
  const queryClient = useQueryClient()
  const workspace = useWorkspace()
  const segments = useQuery(segmentsQuery(workspace.id, search))
  const tableProps = { table: SEGMENTS_TABLE, search, query: segments }
  const count = useDataTableCountLabel({
    ...tableProps,
    scope: [Route.id, workspace.id],
    getCount: data => data.total,
  })
  const [deleting, setDeleting] = useState<Segment | null>(null)
  const columns = useMemo(() => getColumns(setDeleting), [])
  useWorkspaceTitle("Segments")

  const remove = useMutation(
    orpc.segments.delete.mutationOptions({
      onSuccess: async () => {
        await invalidateSegments(queryClient)
        toast.success("Segment deleted")
      },
      onError: toastError,
    }),
  )

  return (
    <WorkspacePage
      title="Segments"
      count={count}
      description="Save filters to choose who receives a broadcast."
      actions={
        <Button
          prefix={<PlusIcon />}
          render={<Link to="/$workspace/segments/new" params={{ workspace: slug }} />}
        >
          New segment
        </Button>
      }
    >
      <RouterPagedDataTable
        aria-label="Segments"
        columns={columns}
        {...tableProps}
        getRowId={segment => segment.id}
        getRowHref={segment =>
          router.buildLocation({
            to: "/$workspace/segments/$segmentId",
            params: { workspace: slug, segmentId: segment.id },
          }).href
        }
        size="identity"
        format={value => formatNumber(value)}
        toolbar={context => (
          <TableToolbar
            search={
              <TableSearch {...context} placeholder="Name or description" label="Search segments" />
            }
          />
        )}
        empty={{
          icon: <SegmentsIcon />,
          title: "No segments yet",
          description:
            "A segment picks contacts by their properties, topics, status, signup date and last click.",
        }}
        filtered={{
          title: "No segments match",
          hint: "Try part of a name or description.",
          clearLabel: "Clear search",
        }}
      />

      <ConfirmItemDialog
        item={deleting}
        title="Delete this segment?"
        description={segment => `Deleting “${segment.name}” keeps all its contacts.`}
        action="Delete segment"
        onClose={() => setDeleting(null)}
        onConfirm={segment =>
          remove.mutateAsync({ workspace: workspace.id, segmentId: segment.id })
        }
      />
    </WorkspacePage>
  )
}
