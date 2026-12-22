import { createFileRoute, notFound } from "@tanstack/react-router"
import { WorkspaceSettingsPage } from "~/components/settings/workspace-settings-page"
import { findWorkspaceSettingsSection } from "~/lib/settings"

export const Route = createFileRoute("/_authed/$workspace/settings/$section")({
  beforeLoad: ({ params }) => {
    const section = findWorkspaceSettingsSection(params.section)
    if (!section) throw notFound()

    return { section }
  },
  component: WorkspaceSettings,
})

function WorkspaceSettings() {
  const section = Route.useRouteContext({ select: context => context.section })

  return <WorkspaceSettingsPage section={section} />
}
