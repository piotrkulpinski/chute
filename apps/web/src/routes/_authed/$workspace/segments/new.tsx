import { useSuspenseQuery } from "@tanstack/react-query"
import { createFileRoute, Link } from "@tanstack/react-router"
import { BackLink } from "@underpin/ui/section-header"
import { WorkspacePage } from "~/components/layout/workspace-page"
import { SegmentEditor } from "~/components/segments/segment-editor"
import { useDocumentTitle } from "~/lib/title"
import { workspaceQuery } from "~/lib/workspaces"

export const Route = createFileRoute("/_authed/$workspace/segments/new")({
  component: NewSegmentPage,
})

function NewSegmentPage() {
  const { workspace: slug } = Route.useParams()
  const { data: workspace } = useSuspenseQuery(workspaceQuery(slug))
  useDocumentTitle(`New segment · ${workspace.name}`)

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
