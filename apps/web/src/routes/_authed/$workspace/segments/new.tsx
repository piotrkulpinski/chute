import { createFileRoute, Link } from "@tanstack/react-router"
import { BackLink } from "@underpin/ui/section-header"
import { WorkspacePage } from "~/components/layout/workspace-page"
import { SegmentEditor } from "~/components/segments/segment-editor"
import { useWorkspace, useWorkspaceTitle } from "~/lib/workspaces"

export const Route = createFileRoute("/_authed/$workspace/segments/new")({
  component: NewSegmentPage,
})

function NewSegmentPage() {
  const { workspace: slug } = Route.useParams()
  const workspace = useWorkspace()
  useWorkspaceTitle("New segment")

  return (
    <WorkspacePage
      back={
        <BackLink render={<Link to="/$workspace/segments" params={{ workspace: slug }} />}>
          Segments
        </BackLink>
      }
      title="New segment"
      description="Pick contacts by their properties, topics, status, signup date and last click."
    >
      <SegmentEditor workspace={workspace} />
    </WorkspacePage>
  )
}
