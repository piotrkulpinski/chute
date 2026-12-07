import { createFileRoute, redirect } from "@tanstack/react-router"

/** A workspace opens on its overview. */
export const Route = createFileRoute("/_authed/$workspace/")({
  beforeLoad: ({ params }) => {
    throw redirect({
      to: "/$workspace/overview",
      params: { workspace: params.workspace },
      replace: true,
    })
  },
})
