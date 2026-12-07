import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
  useSuspenseQuery,
} from "@tanstack/react-query"
import { createFileRoute, redirect } from "@tanstack/react-router"
import { Badge } from "@underpin/ui/badge"
import { Button } from "@underpin/ui/button"
import { ConfirmItemDialog } from "@underpin/ui/confirm-dialog"
import { createDataTableColumnHelper } from "@underpin/ui/data-table-state"
import { RouterPagedDataTable } from "@underpin/ui/router"
import { TableBadgeCell, TableCell, TableDateCell } from "@underpin/ui/table"
import { figureColumn } from "@underpin/ui/table-columns"
import { formatDateTime, formatNumber } from "@underpin/utils"
import { useMemo, useState } from "react"
import { toast } from "sonner"
import { BlocksToolbar } from "~/components/blocks/blocks-toolbar"
import { NewBlockButton } from "~/components/blocks/new-block-button"
import { WorkspacePage } from "~/components/layout/workspace-page"
import { orpc } from "~/lib/api"
import {
  BLOCK_ACTIONS,
  BLOCK_KINDS,
  BLOCKS_TABLE,
  type Block,
  blocksQuery,
  blocksSearchSchema,
  invalidateBlocks,
} from "~/lib/blocks"
import { BlocksIcon } from "~/lib/icons"
import { useDocumentTitle } from "~/lib/title"
import { toastError } from "~/lib/toast"
import { workspaceQuery } from "~/lib/workspaces"

const column = createDataTableColumnHelper<Block>()

/** The list's columns, the last one opening the removal of its row. */
function getColumns(onRemove: (block: Block) => void) {
  return column.columns([
    column.accessor("value", {
      header: "Address or domain",
      cell: ({ row }) => <TableCell className="font-medium">{row.original.value}</TableCell>,
    }),
    column.accessor("action", {
      header: "Action",
      meta: { width: "8rem" },
      cell: ({ row }) => (
        <TableBadgeCell>
          <Badge variant={row.original.action === "block" ? "solid" : "outline"} size="sm">
            {BLOCK_ACTIONS[row.original.action]}
          </Badge>
        </TableBadgeCell>
      ),
    }),
    column.accessor("kind", {
      header: "Kind",
      meta: { width: "8rem" },
      cell: ({ row }) => (
        <TableBadgeCell>
          <Badge variant="outline" size="sm">
            {BLOCK_KINDS[row.original.kind]}
          </Badge>
        </TableBadgeCell>
      ),
    }),
    column.accessor("note", {
      header: "Note",
      meta: { priority: "low" },
      cell: ({ row }) => (
        <TableCell className="text-muted-foreground">{row.original.note ?? ""}</TableCell>
      ),
    }),
    column.accessor("createdAt", {
      header: "Added",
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
            aria-label={`Remove ${row.original.action}: ${row.original.value}`}
            onClick={() => onRemove(row.original)}
          >
            Remove…
          </Button>
        </TableCell>
      ),
    }),
  ])
}

export const Route = createFileRoute("/_authed/$workspace/blocks/")({
  validateSearch: blocksSearchSchema,
  beforeLoad: ({ location, params, search }) => {
    if (BLOCKS_TABLE.hasUnreadablePage(location.search)) {
      throw redirect({
        to: "/$workspace/blocks",
        params,
        search: { ...search, page: undefined },
        replace: true,
      })
    }
  },
  component: BlocksPage,
})

function BlocksPage() {
  const { workspace: slug } = Route.useParams()
  const search = Route.useSearch()
  const queryClient = useQueryClient()
  const { data: workspace } = useSuspenseQuery(workspaceQuery(slug))
  const [removing, setRemoving] = useState<Block | null>(null)
  const columns = useMemo(() => getColumns(setRemoving), [])
  useDocumentTitle(`Blocks · ${workspace.name}`)

  const blocks = useQuery({
    ...blocksQuery(search),
    placeholderData: keepPreviousData,
    select: ({ data, total }) => ({ items: data, total }),
  })
  const remove = useMutation(
    orpc.blocks.remove.mutationOptions({
      onSuccess: async () => {
        await invalidateBlocks(queryClient)
        toast.success("Removed")
      },
      onError: toastError,
    }),
  )

  return (
    <WorkspacePage
      title="Blocks"
      description="Addresses and domains no workspace sends to, and ones the disposable domain check lets through."
      actions={<NewBlockButton />}
    >
      <RouterPagedDataTable
        aria-label="Blocked and allowed addresses and domains"
        columns={columns}
        table={BLOCKS_TABLE}
        search={search}
        query={blocks}
        getRowId={block => block.id}
        format={value => formatNumber(value)}
        empty={{
          icon: <BlocksIcon />,
          title: "Nothing blocked or allowed",
          description:
            "Block an address or a whole domain to stop every workspace sending to it, or allow one the disposable domain check would refuse.",
        }}
        filtered={{
          title: "Nothing matches",
          hint: "Try part of the address or domain.",
          clearLabel: "Clear filters",
        }}
        toolbar={context => <BlocksToolbar {...context} />}
      />

      <ConfirmItemDialog
        item={removing}
        title="Remove this entry?"
        description={block =>
          block.action === "block"
            ? `Every workspace may send to ${block.value} again, which can hurt the sending reputation they share.`
            : `${block.value} goes back under the disposable domain check, so a new address there is refused.`
        }
        action="Remove"
        onClose={() => setRemoving(null)}
        onConfirm={block => remove.mutateAsync({ id: block.id })}
      />
    </WorkspacePage>
  )
}
