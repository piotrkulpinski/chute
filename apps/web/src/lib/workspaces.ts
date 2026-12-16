import { isMailbox } from "@chute/core/email"
import {
  isHttpsUrl,
  isPublicDomain,
  isWorkspaceSlug,
  PUBLIC_DOMAIN_RULE,
  WORKSPACE_SLUG_RULE,
} from "@chute/core/workspaces"
import {
  type QueryClient,
  useMutation,
  useQuery,
  useQueryClient,
  useSuspenseQuery,
} from "@tanstack/react-query"
import { useParams, useRouterState } from "@tanstack/react-router"
import { z } from "zod"
import { orpc } from "~/lib/api"
import type { AppOutputs } from "~/lib/api-contract"
import { useDocumentTitle } from "~/lib/title"

export type Workspace = AppOutputs["workspaces"]["get"]

const workspaceName = z
  .string()
  .trim()
  .min(1, "Name the workspace.")
  .max(100, "Use at most 100 characters.")

/** The New workspace form. An empty slug is derived from the name by the API. */
export const newWorkspaceSchema = z.object({
  name: workspaceName,
  slug: z.string().refine(slug => slug === "" || isWorkspaceSlug(slug), WORKSPACE_SLUG_RULE),
})

export const workspaceDetailsSchema = z.object({
  name: workspaceName,
  slug: z.string().refine(isWorkspaceSlug, WORKSPACE_SLUG_RULE),
})

/** An optional domain field. An empty one clears the value, so it parses to null. */
const optionalDomain = z
  .string()
  .trim()
  .toLowerCase()
  .refine(domain => domain === "" || isPublicDomain(domain), PUBLIC_DOMAIN_RULE)
  .transform(domain => domain || null)

export const publicPagesSchema = z.object({
  publicDomain: optionalDomain,
  confirmRedirectUrl: z
    .string()
    .trim()
    .refine(url => url === "" || isHttpsUrl(url), "Use an HTTPS URL.")
    .transform(url => url || null),
})

const MAILBOX_RULE = "Use an address, alone or with a name: Name <hello@example.com>."

/** An optional sender field. An empty one clears the value, so it parses to null. */
const optionalMailbox = z
  .string()
  .trim()
  .refine(value => value === "" || isMailbox(value), MAILBOX_RULE)
  .transform(value => value || null)

export const transactionalSenderSchema = z.object({
  transactionalFrom: optionalMailbox,
  transactionalReplyTo: optionalMailbox,
})

export const marketingSchema = z.object({
  marketingFrom: optionalMailbox,
  marketingReplyTo: optionalMailbox,
  marketingDomain: optionalDomain,
})

/** Every workspace the signed-in person reaches, by name. */
export function workspacesQuery() {
  return orpc.workspaces.list.queryOptions({ select: ({ data }) => data })
}

/** One workspace, by its id or its slug. */
export function workspaceQuery(workspace: string) {
  return orpc.workspaces.get.queryOptions({ input: { workspace } })
}

export function useWorkspaces() {
  return useQuery(workspacesQuery())
}

/** The slug in the URL, on any page under `/$workspace`, or undefined elsewhere. */
export function useWorkspaceSlug() {
  return useRouterState({
    select: state =>
      state.matches.find(match => match.routeId === "/_authed/$workspace")?.params.workspace,
  })
}

/**
 * The workspace of the page on screen, on any page under `/$workspace`. The workspace route loads
 * it before the page renders, so it never suspends.
 */
export function useWorkspace() {
  const { workspace } = useParams({ from: "/_authed/$workspace" })
  return useSuspenseQuery(workspaceQuery(workspace)).data
}

export function useWorkspaceTitle(page: string) {
  const workspace = useWorkspace()
  useDocumentTitle(`${page} · ${workspace.name}`)
}

/** The workspace the page belongs to, from the list the switcher reads, while it loads too. */
export function useCurrentWorkspace() {
  const slug = useWorkspaceSlug()
  const { data: workspaces } = useWorkspaces()
  if (!slug) return

  return workspaces?.find(workspace => workspace.slug === slug)
}

export async function invalidateWorkspaces(queryClient: QueryClient) {
  await queryClient.invalidateQueries({ queryKey: orpc.workspaces.key() })
}

/** Saves part of a workspace's settings, then refetches every workspace read. */
export function useUpdateWorkspace() {
  const queryClient = useQueryClient()

  return useMutation(
    orpc.workspaces.update.mutationOptions({
      onSuccess: () => invalidateWorkspaces(queryClient),
    }),
  )
}
