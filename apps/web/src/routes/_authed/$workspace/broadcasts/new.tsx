import { useSuspenseQuery } from "@tanstack/react-query"
import { createFileRoute, Link } from "@tanstack/react-router"
import { BackLink } from "@underpin/ui/section-header"
import { BroadcastEditor } from "~/components/broadcasts/broadcast-editor"
import { WorkspacePage } from "~/components/layout/workspace-page"
import { useDocumentTitle } from "~/lib/title"
import { topicsQuery } from "~/lib/topics"
import { workspaceQuery } from "~/lib/workspaces"

export const Route = createFileRoute("/_authed/$workspace/broadcasts/new")({
  loader: async ({ params, context }) => {
    const workspace = await context.queryClient.ensureQueryData(workspaceQuery(params.workspace))
    await context.queryClient.ensureQueryData(topicsQuery(workspace.id))
  },
  component: NewBroadcastPage,
})

function NewBroadcastPage() {
  const { workspace: slug } = Route.useParams()
  const { data: workspace } = useSuspenseQuery(workspaceQuery(slug))
  useDocumentTitle(`New broadcast · ${workspace.name}`)

  return (
    <WorkspacePage
      back={
        <BackLink render={<Link to="/$workspace/broadcasts" params={{ workspace: slug }} />}>
          Broadcasts
        </BackLink>
      }
      title="New broadcast"
      description="Save a draft, send yourself a test, then schedule it for approval."
    >
      <BroadcastEditor workspace={workspace.id} slug={slug} />
    </WorkspacePage>
  )
}
