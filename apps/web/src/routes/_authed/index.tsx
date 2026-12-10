import { createFileRoute, redirect } from "@tanstack/react-router"
import { Button } from "@underpin/ui/button"
import { EmptyState } from "@underpin/ui/empty-state"
import { MailIcon, PlusIcon } from "@underpin/ui/icons"
import { Page } from "@underpin/ui/page"
import { useState } from "react"
import { WorkspaceDialog } from "~/components/layout/workspace-dialog"
import { useDocumentTitle } from "~/lib/title"
import { workspacesQuery } from "~/lib/workspaces"

export const Route = createFileRoute("/_authed/")({
  // The home is the first workspace. Only a person with none stays here, to create one.
  loader: async ({ context }) => {
    const { data: workspaces } = await context.queryClient.ensureQueryData(workspacesQuery())
    const [first] = workspaces
    if (first) {
      throw redirect({ to: "/$workspace", params: { workspace: first.slug }, replace: true })
    }
  },
  component: FirstWorkspacePage,
})

/** The first run: no workspace yet, so the page offers to create one. */
function FirstWorkspacePage() {
  const [isCreating, setIsCreating] = useState(false)
  useDocumentTitle("New workspace")

  return (
    <Page>
      <EmptyState
        icon={<MailIcon />}
        title="Create your first workspace"
        description="A workspace holds one app’s senders, API keys, contacts and messages."
        action={
          <Button prefix={<PlusIcon />} onClick={() => setIsCreating(true)}>
            New workspace…
          </Button>
        }
      />

      <WorkspaceDialog open={isCreating} onOpenChange={setIsCreating} />
    </Page>
  )
}
