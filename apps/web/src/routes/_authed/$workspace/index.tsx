import { createFileRoute, redirect } from "@tanstack/react-router"

export const Route = createFileRoute("/_authed/$workspace/")({
  beforeLoad: ({ params }) => {
    throw redirect({
      to: "/$workspace/overview",
      params: { workspace: params.workspace },
      replace: true,
    })
  },
})
