import { ORPCError } from "@orpc/client"
import { createFileRoute, notFound, Outlet, redirect } from "@tanstack/react-router"
import { workspaceQuery } from "~/lib/workspaces"

/**
 * Every page of one workspace, named by its slug. A workspace that does not exist is a 404, and
 * one named by its id moves to its slug, so the URL always reads the same.
 */
export const Route = createFileRoute("/_authed/$workspace")({
  loader: async ({ params, context, location }) => {
    try {
      const workspace = await context.queryClient.ensureQueryData(workspaceQuery(params.workspace))
      if (workspace.slug === params.workspace) return

      throw redirect({
        href: location.href.replace(`/${params.workspace}`, `/${workspace.slug}`),
        replace: true,
      })
    } catch (error) {
      if (error instanceof ORPCError && error.code === "NOT_FOUND") throw notFound()
      throw error
    }
  },
  component: Outlet,
})
