import {
  findWorkspaceSenderDomain,
  formatWorkspaceSlug,
  isWorkspaceSlug,
  WORKSPACE_ICON_MAX_BYTES,
  WORKSPACE_SLUG_RULE,
} from "@chute/core/workspaces"
import { isUniqueViolation } from "@chute/database/errors"
import {
  createWorkspace,
  findWorkspaceByHost,
  getWorkspaceIconStatus,
  listWorkspaces,
  updateWorkspace,
  updateWorkspaceSenders,
} from "@chute/database/workspaces"
import { BROADCAST_LAYOUT_KEYS } from "@chute/layouts/broadcast-email"
import { ORPCError } from "@orpc/server"
import { findImageType } from "@underpin/favicon"
import { z } from "zod"
import { isPrivateHost } from "../../lib/public-host"
import { fetchWorkspaceFavicon } from "../../lib/workspace-icon"
import {
  adminProcedure,
  authedProcedure,
  personProcedure,
  workspaceMiddleware,
} from "../procedures"
import {
  confirmRedirectUrl,
  mailbox,
  marketingDomain,
  publicDomain,
  workspaceBranding,
  workspaceInput,
  workspaceOutput,
  workspaceSlug,
} from "../schemas"

const WORKSPACE_NAME = z.string().trim().min(1).max(100)

const WORKSPACE_WITH_ICON = workspaceOutput.extend({
  hasIcon: z.boolean().describe("The workspace has an uploaded icon or a saved sender favicon."),
})

const ICON_TYPES = new Set(["image/png", "image/jpeg", "image/webp"])

const WORKSPACE_ICON = z
  .base64()
  .max(4 * Math.ceil(WORKSPACE_ICON_MAX_BYTES / 3))
  .transform(value => Uint8Array.fromBase64(value))
  .refine(bytes => ICON_TYPES.has(findImageType(bytes) ?? ""), "Use a PNG, JPEG or WebP image.")

const SLUG_TAKEN = "Another workspace has this slug."

/** The domains a workspace write may set, by field, with the words a refusal names them by. */
const DOMAIN_FIELDS = {
  publicDomain: "public domain",
  marketingDomain: "marketing domain",
} as const

type DomainField = keyof typeof DOMAIN_FIELDS

type DomainInput = Partial<Record<DomainField, string | null>>

/**
 * Refuses a host of the app as a public or marketing domain: a request to it never reaches the
 * public pages, so the links in the workspace's emails would answer 404.
 */
function assertNotPrivateHost(input: DomainInput) {
  for (const field of Object.keys(DOMAIN_FIELDS) as DomainField[]) {
    const domain = input[field]
    if (!domain || !isPrivateHost(domain)) continue

    throw new ORPCError("BAD_REQUEST", {
      message: `The ${DOMAIN_FIELDS[field]} must differ from the app's own host.`,
    })
  }
}

/**
 * The conflict of a domain another workspace holds, as its public or its marketing domain, or
 * undefined. A host reaches one workspace's pages, so it may belong to one workspace only. The
 * unique index on each column covers a race within that column.
 */
async function findDomainConflict(workspaceId: string, input: DomainInput) {
  for (const field of Object.keys(DOMAIN_FIELDS) as DomainField[]) {
    const domain = input[field]
    const holder = domain ? await findWorkspaceByHost(domain) : undefined
    if (holder && holder.id !== workspaceId) {
      return new ORPCError("CONFLICT", {
        message: `Another workspace uses this domain. Choose another ${DOMAIN_FIELDS[field]}.`,
      })
    }
  }

  return
}

export const workspacesRouter = {
  list: authedProcedure
    .meta({ readOnly: true })
    .route({
      method: "GET",
      path: "/workspaces",
      operationId: "listWorkspaces",
      summary: "List the workspaces the caller reaches",
      description: "A person reaches every workspace. An API key reaches its own.",
    })
    .output(z.object({ data: z.array(WORKSPACE_WITH_ICON) }))
    .handler(async ({ context }) => {
      const { caller } = context
      if (caller.kind === "person") return { data: await listWorkspaces() }

      return { data: await listWorkspaces({ onlyId: caller.apiKey.workspaceId }) }
    }),

  get: authedProcedure
    .meta({ readOnly: true })
    .route({
      method: "GET",
      path: "/workspaces/{workspace}",
      operationId: "getWorkspace",
      summary: "Get a workspace",
    })
    .input(workspaceInput)
    .use(workspaceMiddleware)
    .output(WORKSPACE_WITH_ICON.extend({ hasCustomIcon: z.boolean() }))
    .handler(async ({ context }) => ({
      ...context.workspace,
      ...(await getWorkspaceIconStatus(context.workspace.id)),
    })),

  create: personProcedure
    .route({
      method: "POST",
      path: "/workspaces",
      successStatus: 201,
      operationId: "createWorkspace",
      summary: "Create a workspace",
      description: "Only a signed-in person may create one. An API key gets 403.",
    })
    .input(
      z.object({
        name: WORKSPACE_NAME,
        slug: workspaceSlug.optional().describe("Derived from the name when left out."),
      }),
    )
    .output(workspaceOutput)
    .handler(async ({ input }) => {
      const slug = input.slug ?? formatWorkspaceSlug(input.name)

      // A name can derive a slug that is too short or reserved, which is the caller's to fix.
      if (!isWorkspaceSlug(slug)) {
        throw new ORPCError("BAD_REQUEST", {
          message: `The name gives the slug "${slug}". ${WORKSPACE_SLUG_RULE} Choose a slug.`,
        })
      }

      try {
        return await createWorkspace({ name: input.name, slug })
      } catch (error) {
        if (!isUniqueViolation(error)) throw error
        throw new ORPCError("CONFLICT", { message: SLUG_TAKEN })
      }
    }),

  // Off the MCP server: a new slug breaks every app and URL that names the old one, and a new
  // public domain breaks every link in the emails already sent, so a person changes them on
  // purpose rather than an agent on the way to something else.
  update: adminProcedure
    .meta({ mcp: false })
    .route({
      method: "PATCH",
      path: "/workspaces/{workspace}",
      operationId: "updateWorkspace",
      summary: "Change a workspace's name, slug, icon, domains, redirect, branding or layout",
      description: [
        "A field left out keeps its value. `branding` replaces the whole branding, and null",
        "clears it, as it does every domain and `confirmRedirectUrl`. A new public or",
        "marketing domain breaks the links in every email sent before from it. A domain may",
        "belong to one workspace only. Needs the `admin` scope.",
      ].join(" "),
    })
    .input(
      workspaceInput.extend({
        name: WORKSPACE_NAME.optional(),
        slug: workspaceSlug.optional(),
        publicDomain: publicDomain.nullable().optional(),
        marketingDomain: marketingDomain.nullable().optional(),
        confirmRedirectUrl: confirmRedirectUrl.nullable().optional(),
        branding: workspaceBranding.nullable().optional(),
        icon: WORKSPACE_ICON.nullable()
          .optional()
          .describe(
            `A base64-encoded PNG, JPEG or WebP up to ${WORKSPACE_ICON_MAX_BYTES / 1024} KiB. Null restores the sender’s favicon.`,
          ),
        layoutKey: z
          .enum(BROADCAST_LAYOUT_KEYS)
          .nullable()
          .optional()
          .describe("The layout that renders the workspace's broadcasts. Null picks the default."),
      }),
    )
    .use(workspaceMiddleware)
    .output(workspaceOutput)
    .handler(async ({ input, context }) => {
      assertNotPrivateHost(input)

      const domainConflict = await findDomainConflict(context.workspace.id, input)
      if (domainConflict) throw domainConflict

      try {
        return await updateWorkspace({
          id: context.workspace.id,
          name: input.name,
          slug: input.slug,
          publicDomain: input.publicDomain,
          marketingDomain: input.marketingDomain,
          confirmRedirectUrl: input.confirmRedirectUrl,
          branding: input.branding,
          icon: input.icon,
          layoutKey: input.layoutKey,
        })
      } catch (error) {
        if (!isUniqueViolation(error)) throw error
        const conflict = await findDomainConflict(context.workspace.id, input)
        throw conflict ?? new ORPCError("CONFLICT", { message: SLUG_TAKEN })
      }
    }),

  // Person-only: a send without `from` goes out as the stored sender, and a send may name any
  // address on its domain, so a key that set it could send as any domain.
  updateSenders: personProcedure
    .route({
      method: "PATCH",
      path: "/workspaces/{workspace}/senders",
      operationId: "updateWorkspaceSenders",
      summary: "Change the sender of each stream",
      description: [
        "Sets the `From` and reply-to of transactional and marketing email. A field left out",
        "keeps its value, and null clears it. Only a signed-in person may change them: a send",
        "may name any address on the sender's domain. An API key gets 403.",
      ].join(" "),
    })
    .input(
      workspaceInput.extend({
        transactionalFrom: mailbox
          .nullable()
          .optional()
          .describe(
            "The `From` of transactional email when a send names none, such as `App <hello@example.com>`.",
          ),
        transactionalReplyTo: mailbox
          .nullable()
          .optional()
          .describe("The reply-to of transactional email."),
        marketingFrom: mailbox
          .nullable()
          .optional()
          .describe(
            "The `From` of marketing email, on a domain the marketing account verified, such as `App <news@news.example.com>`.",
          ),
        marketingReplyTo: mailbox
          .nullable()
          .optional()
          .describe("The reply-to of marketing email."),
      }),
    )
    .use(workspaceMiddleware)
    .output(workspaceOutput)
    .handler(async ({ input, context }) => {
      const { workspace } = context
      const { workspace: _reference, ...senders } = input
      const {
        transactionalFrom = workspace.transactionalFrom,
        marketingFrom = workspace.marketingFrom,
      } = senders
      const domain = findWorkspaceSenderDomain({ transactionalFrom, marketingFrom })
      const saved = await updateWorkspaceSenders(workspace, {
        ...senders,
        favicon:
          domain === findWorkspaceSenderDomain(workspace)
            ? undefined
            : await fetchWorkspaceFavicon(domain),
      })
      if (!saved) {
        throw new ORPCError("CONFLICT", { message: "The sender changed. Reload and try again." })
      }
      return saved
    }),
}
