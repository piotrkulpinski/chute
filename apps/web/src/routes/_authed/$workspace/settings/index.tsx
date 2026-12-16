import { createFileRoute, redirect } from "@tanstack/react-router"
import { DEFAULT_WORKSPACE_SETTINGS_SECTION } from "~/lib/settings"

export const Route = createFileRoute("/_authed/$workspace/settings/")({
  beforeLoad: ({ params }) => {
    throw redirect({
      to: "/$workspace/settings/$section",
      params: { workspace: params.workspace, section: DEFAULT_WORKSPACE_SETTINGS_SECTION },
      replace: true,
    })
  },
})
