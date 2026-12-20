import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { createFileRoute, redirect } from "@tanstack/react-router"
import { Badge } from "@underpin/ui/badge"
import { Button } from "@underpin/ui/button"
import { ConfirmItemDialog } from "@underpin/ui/confirm-dialog"
import { createDataTableColumnHelper } from "@underpin/ui/data-table-state"
import { useDataTableCountLabel } from "@underpin/ui/paged-data-table"
import { RouterPagedDataTable } from "@underpin/ui/router"
import { TableBadgeCell, TableCell } from "@underpin/ui/table"
import { formatNumber } from "@underpin/utils"
import { useMemo, useState } from "react"
import { toast } from "sonner"
import { BlocksToolbar } from "~/components/blocks/blocks-toolbar"
import { NewBlockButton } from "~/components/blocks/new-block-button"
import { WorkspacePage } from "~/components/layout/workspace-page"
import { TableTimeCell } from "~/components/table-time-cell"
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
import { TABLE_TIME_WIDTH } from "~/lib/table-time"
import { toastError } from "~/lib/toast"
import { useWorkspaceTitle } from "~/lib/workspaces"

const COLUMN = createDataTableColumnHelper<Block>()

function getColumns(onRemove: (block: Block) => void) {
  return COLUMN.columns([
    COLUMN.accessor("value", {
      header: "Address or domain",
      cell: ({ row }) => <TableCell className="font-medium">{row.original.value}</TableCell>,
    }),
    COLUMN.accessor("action", {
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
    COLUMN.accessor("kind", {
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
    COLUMN.accessor("note", {
      header: "Note",
      meta: { priority: "low" },
      cell: ({ row }) => (
        <TableCell className="text-muted-foreground">{row.original.note ?? ""}</TableCell>
      ),
    }),
    COLUMN.accessor("createdAt", {
      header: "Added",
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
  const search = Route.useSearch()
  const queryClient = useQueryClient()
  const [removing, setRemoving] = useState<Block | null>(null)
  const columns = useMemo(() => getColumns(setRemoving), [])
  useWorkspaceTitle("Blocks")

  const blocks = useQuery(blocksQuery(search))
  const tableProps = { table: BLOCKS_TABLE, search, query: blocks }
  const count = useDataTableCountLabel({
    ...tableProps,
    scope: [Route.id],
    getCount: data => data.total,
  })
  const remove = useMutation(
    orpc.blocks.delete.mutationOptions({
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
      count={count}
      description="Addresses and domains no workspace sends to, and ones the disposable domain check lets through."
      actions={<NewBlockButton />}
    >
      <RouterPagedDataTable
        aria-label="Blocked and allowed addresses and domains"
        columns={columns}
        {...tableProps}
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
        onConfirm={block => remove.mutateAsync({ blockId: block.id })}
      />
    </WorkspacePage>
  )
}
