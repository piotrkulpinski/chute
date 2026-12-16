import {
  formatWorkspaceSlug,
  isHttpsUrl,
  isPublicDomain,
  isWorkspaceSlug,
  type WorkspaceBranding,
} from "@chute/core/workspaces"
import { Prisma, type Workspace } from "./generated/client/client"
import { db } from "./index"

interface CreateWorkspaceOptions {
  name: string
  /** Derived from the name when left out. */
  slug?: string
}

/** Creates a workspace. Throws when the slug is invalid or another workspace holds it. */
export async function createWorkspace({ name, slug }: CreateWorkspaceOptions) {
  const trimmedName = name.trim()
  if (!trimmedName) throw new Error("A workspace needs a name")

  const workspaceSlug = slug ?? formatWorkspaceSlug(trimmedName)

  if (!isWorkspaceSlug(workspaceSlug)) {
    throw new Error(`"${workspaceSlug}" is not a valid workspace slug`)
  }

  return await db.workspace.create({ data: { name: trimmedName, slug: workspaceSlug } })
}

type SenderChanges = Partial<
  Pick<
    Workspace,
    "transactionalFrom" | "transactionalReplyTo" | "marketingFrom" | "marketingReplyTo"
  >
>

interface UpdateWorkspaceOptions extends SenderChanges {
  id: string
  name?: string
  slug?: string
  /** Replaces the whole branding. Null clears it. */
  branding?: WorkspaceBranding | null
  icon?: Uint8Array<ArrayBuffer> | null
  /** The host of the recipients' pages, lowercase. Null clears it. */
  publicDomain?: string | null
  /** The host of the marketing stream's pages and links, lowercase. Null clears it. */
  marketingDomain?: string | null
  /** An HTTPS URL a confirmed link redirects to. Null clears it. */
  confirmRedirectUrl?: string | null
  /** The layout in `@chute/layouts` that renders the workspace's broadcasts. Null clears it. */
  layoutKey?: string | null
}

/** The column value for a branding write: left out, cleared, or replaced. */
function toBrandingColumn(branding: WorkspaceBranding | null | undefined) {
  if (branding === undefined) return
  if (branding === null) return Prisma.DbNull

  return { ...branding }
}

/**
 * Renames a workspace, changes its slug, its domains, its senders or its confirmation redirect,
 * or replaces its branding. Throws when the name is empty, the slug, a domain or the URL is
 * invalid, another workspace holds the slug or a domain in the same column, or no workspace has
 * the id. A domain another workspace holds in the other column is the caller's to refuse, with
 * `findWorkspaceByHost`.
 */
export async function updateWorkspace({
  id,
  name,
  slug,
  branding,
  icon,
  publicDomain,
  marketingDomain,
  confirmRedirectUrl,
  transactionalFrom,
  transactionalReplyTo,
  marketingFrom,
  marketingReplyTo,
  layoutKey,
}: UpdateWorkspaceOptions) {
  const trimmedName = name?.trim()
  if (trimmedName === "") throw new Error("A workspace needs a name")

  if (slug !== undefined && !isWorkspaceSlug(slug)) {
    throw new Error(`"${slug}" is not a valid workspace slug`)
  }

  for (const domain of [publicDomain, marketingDomain]) {
    if (typeof domain === "string" && !isPublicDomain(domain)) {
      throw new Error(`"${domain}" is not a valid public domain`)
    }
  }

  if (typeof confirmRedirectUrl === "string" && !isHttpsUrl(confirmRedirectUrl)) {
    throw new Error(`"${confirmRedirectUrl}" is not an HTTPS URL`)
  }

  return await db.workspace.update({
    where: { id },
    data: {
      name: trimmedName,
      slug,
      branding: toBrandingColumn(branding),
      icon,
      publicDomain,
      marketingDomain,
      confirmRedirectUrl,
      transactionalFrom,
      transactionalReplyTo,
      marketingFrom,
      marketingReplyTo,
      layoutKey,
    },
  })
}

interface ListWorkspacesOptions {
  onlyId?: string
}

type ListedWorkspace = Awaited<ReturnType<typeof createWorkspace>> & { hasIcon: boolean }

/** Raw SQL bypasses Prisma's omit settings, so list only the public fields. */
export async function listWorkspaces({ onlyId }: ListWorkspacesOptions = {}) {
  const filter = onlyId === undefined ? Prisma.empty : Prisma.sql`WHERE id = ${onlyId}`

  return await db.$queryRaw<ListedWorkspace[]>`
    SELECT id, name, slug, "publicDomain", "marketingDomain", "confirmRedirectUrl",
           "transactionalFrom", "transactionalReplyTo", "marketingFrom", "marketingReplyTo",
           branding, "layoutKey", "createdAt", "updatedAt",
           (icon IS NOT NULL OR favicon IS NOT NULL) AS "hasIcon"
    FROM "Workspace"
    ${filter}
    ORDER BY name`
}

/** The workspace a reference names, by id or by slug, or undefined. */
export async function findWorkspace(reference: string) {
  const workspace = await db.workspace.findFirst({
    where: { OR: [{ id: reference }, { slug: reference }] },
  })
  return workspace ?? undefined
}

/** The workspace with this slug, or undefined. */
export async function findWorkspaceBySlug(slug: string) {
  const workspace = await db.workspace.findUnique({ where: { slug } })
  return workspace ?? undefined
}

/**
 * The workspace whose public domain or marketing domain is this host, or undefined. Both serve
 * the same public routes. The host is matched as stored: lowercase, without a port.
 */
export async function findWorkspaceByHost(host: string) {
  const workspace = await db.workspace.findFirst({
    where: { OR: [{ publicDomain: host }, { marketingDomain: host }] },
  })
  return workspace ?? undefined
}

/**
 * The secret that signs the workspace's links. Every other query leaves it out, so only a caller
 * that signs or checks a link reads it. Undefined when the workspace is gone.
 */
export async function findWorkspaceTokenSecret(id: string) {
  const workspace = await db.workspace.findUnique({
    where: { id },
    select: { tokenSecret: true },
  })
  return workspace?.tokenSecret
}

export async function listWorkspacesMissingFavicon() {
  return await db.workspace.findMany({
    where: {
      favicon: null,
      OR: [{ transactionalFrom: { not: null } }, { marketingFrom: { not: null } }],
    },
    select: { id: true, transactionalFrom: true, marketingFrom: true },
  })
}

/** Only the image route reads the bytes, so listing workspaces stays small. */
export async function findWorkspaceIcon(id: string) {
  return await db.workspace.findUnique({
    where: { id },
    select: { icon: true, favicon: true, updatedAt: true },
  })
}

export async function getWorkspaceIconStatus(id: string) {
  const { icon, favicon } = await db.workspace.count({
    where: { id },
    select: { icon: true, favicon: true },
  })
  return { hasIcon: icon > 0 || favicon > 0, hasCustomIcon: icon > 0 }
}

/** Save the sender and its favicon together unless a sender changed during the download. */
export async function updateWorkspaceSenders(
  workspace: Pick<Workspace, "id" | "transactionalFrom" | "marketingFrom">,
  data: SenderChanges & { favicon?: Uint8Array<ArrayBuffer> | null },
) {
  const { id, transactionalFrom, marketingFrom } = workspace
  const [saved] = await db.workspace.updateManyAndReturn({
    where: { id, transactionalFrom, marketingFrom },
    data,
  })
  return saved
}
