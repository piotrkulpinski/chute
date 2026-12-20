import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query"
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router"
import { Button } from "@underpin/ui/button"
import { ConfirmItemDialog } from "@underpin/ui/confirm-dialog"
import { DeleteIcon } from "@underpin/ui/icons"
import { BackLink } from "@underpin/ui/section-header"
import { useState } from "react"
import { toast } from "sonner"
import { WorkspacePage } from "~/components/layout/workspace-page"
import { SegmentEditor } from "~/components/segments/segment-editor"
import { orpc, rethrowNotFound } from "~/lib/api"
import { invalidateSegments, type Segment, segmentQuery } from "~/lib/segments"
import { toastError } from "~/lib/toast"
import { workspaceQuery, useWorkspace, useWorkspaceTitle } from "~/lib/workspaces"

export const Route = createFileRoute("/_authed/$workspace/segments/$segmentId")({
  loader: async ({ params, context }) => {
    const workspace = await context.queryClient.query(workspaceQuery(params.workspace))

    await context.queryClient
      .query(segmentQuery(workspace.id, params.segmentId))
      .catch(rethrowNotFound)
  },
  component: SegmentPage,
})

function SegmentPage() {
  const { workspace: slug, segmentId } = Route.useParams()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const workspace = useWorkspace()
  const { data: segment } = useSuspenseQuery(segmentQuery(workspace.id, segmentId))
  const [pendingDelete, setPendingDelete] = useState<Segment | null>(null)
  useWorkspaceTitle(segment.name)

  const remove = useMutation(
    orpc.segments.delete.mutationOptions({
      onSuccess: async () => {
        toast.success("Segment deleted")
        await navigate({
          ignoreBlocker: true,
          to: "/$workspace/segments",
          params: { workspace: slug },
        })
        await invalidateSegments(queryClient)
      },
      onError: toastError,
    }),
  )

  return (
    <WorkspacePage
      back={
        <BackLink render={<Link to="/$workspace/segments" params={{ workspace: slug }} />}>
          Segments
        </BackLink>
      }
      title={segment.name}
      description={segment.description ?? "A saved filter over the contacts."}
      actions={
        <Button
          variant="secondary"
          prefix={<DeleteIcon />}
          onClick={() => setPendingDelete(segment)}
        >
          Delete…
        </Button>
      }
    >
      <SegmentEditor key={segment.id} workspace={workspace} segment={segment} />

      <ConfirmItemDialog
        item={pendingDelete}
        title="Delete this segment?"
        description={item => `${item.name} is deleted. Its contacts stay.`}
        action="Delete segment"
        onClose={() => setPendingDelete(null)}
        onConfirm={item => remove.mutateAsync({ workspace: workspace.id, segmentId: item.id })}
      />
    </WorkspacePage>
  )
}
