import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query"
import { createFileRoute, Link } from "@tanstack/react-router"
import { Badge } from "@underpin/ui/badge"
import { Button } from "@underpin/ui/button"
import { ConfirmItemDialog } from "@underpin/ui/confirm-dialog"
import { EmptyState } from "@underpin/ui/empty-state"
import { formatCount } from "@underpin/utils"
import { useState } from "react"
import { toast } from "sonner"
import { WorkspacePage } from "~/components/layout/workspace-page"
import { RowAction } from "~/components/row-action"
import { SettingsList, SettingsListRow } from "~/components/settings-list"
import { orpc } from "~/lib/api"
import { DeleteIcon, PlusIcon, SegmentsIcon } from "~/lib/icons"
import {
  formatConditionCount,
  formatSegmentScope,
  invalidateSegments,
  type Segment,
  segmentCountQuery,
  segmentsQuery,
} from "~/lib/segments"
import { useDocumentTitle } from "~/lib/title"
import { toastError } from "~/lib/toast"
import { workspaceQuery } from "~/lib/workspaces"

export const Route = createFileRoute("/_authed/$workspace/segments/")({
  component: SegmentsPage,
})

interface SegmentCountBadgeProps {
  workspace: string
  segment: Segment
}

/** How many contacts a segment holds now, or why it cannot count them. */
function SegmentCountBadge({ workspace, segment }: SegmentCountBadgeProps) {
  const count = useQuery({ ...segmentCountQuery(workspace, segment.id), retry: false })

  if (count.isError) {
    return (
      <Badge variant="outline" size="sm" tone="danger">
        Needs a fix
      </Badge>
    )
  }
  if (!count.data) return

  return (
    <Badge variant="outline" size="sm">
      {formatCount(count.data.count, "contact")}
    </Badge>
  )
}

function SegmentsPage() {
  const { workspace: slug } = Route.useParams()
  const queryClient = useQueryClient()
  const { data: workspace } = useSuspenseQuery(workspaceQuery(slug))
  const segments = useQuery(segmentsQuery(workspace.id))
  const [deleting, setDeleting] = useState<Segment | null>(null)
  useDocumentTitle(`Segments · ${workspace.name}`)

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
      description="Saved filters over the contacts, which a broadcast sends to."
      actions={
        <Button
          prefix={<PlusIcon />}
          render={<Link to="/$workspace/segments/new" params={{ workspace: slug }} />}
        >
          New segment
        </Button>
      }
    >
      <SettingsList
        query={segments}
        empty={
          <EmptyState
            icon={<SegmentsIcon />}
            title="No segments yet"
            description="A segment picks contacts by their properties, topics, status, signup date and last click."
          />
        }
      >
        {segment => (
          <SettingsListRow
            key={segment.id}
            name={
              <Link
                to="/$workspace/segments/$segmentId"
                params={{ workspace: slug, segmentId: segment.id }}
                className="hover:underline"
              >
                {segment.name}
              </Link>
            }
            badges={<SegmentCountBadge workspace={workspace.id} segment={segment} />}
            detail={[
              formatConditionCount(segment.filter),
              formatSegmentScope(segment),
              segment.description,
            ]
              .filter(Boolean)
              .join(" · ")}
            actions={
              <RowAction
                tooltip="Delete"
                label={`Delete segment: ${segment.name}`}
                icon={<DeleteIcon />}
                onClick={() => setDeleting(segment)}
              />
            }
          />
        )}
      </SettingsList>

      <ConfirmItemDialog
        item={deleting}
        title="Delete this segment?"
        description={segment => `${segment.name} is deleted. Its contacts stay.`}
        action="Delete segment"
        onClose={() => setDeleting(null)}
        onConfirm={segment => remove.mutateAsync({ workspace: workspace.id, id: segment.id })}
      />
    </WorkspacePage>
  )
}
