import { createFileRoute, Outlet, redirect } from "@tanstack/react-router"
import { rethrowNotFound } from "~/lib/api"
import { workspaceQuery } from "~/lib/workspaces"

/**
 * Every page of one workspace, named by its slug. A workspace that does not exist is a 404, and
 * one named by its id moves to its slug, so the URL always reads the same.
 */
export const Route = createFileRoute("/_authed/$workspace")({
  // Remount the query observers so pagination and previews never carry data across workspaces.
  remountDeps: ({ params }) => params.workspace,
  loader: async ({ params, context, location }) => {
    const workspace = await context.queryClient
      .query(workspaceQuery(params.workspace))
      .catch(rethrowNotFound)
    if (workspace.slug === params.workspace) return

    throw redirect({
      href: location.href.replace(`/${params.workspace}`, `/${workspace.slug}`),
      replace: true,
    })
  },
  component: Outlet,
})
