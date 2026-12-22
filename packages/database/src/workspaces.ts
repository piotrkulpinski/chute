import {
  formatWorkspaceSlug,
  isHttpsUrl,
  isPublicDomain,
  isWorkspaceSlug,
  type WorkspaceBranding,
} from "@chute/core/workspaces"
import { and, eq, isNull, isNotNull, or, sql, type SQL } from "drizzle-orm"
import { db, requireRow } from "./index"
import { workspaces } from "./schema"

// The token secret signs recipients' links. Only the image route needs the icon bytes.
const WORKSPACE_SELECT = {
  id: workspaces.id,
  name: workspaces.name,
  slug: workspaces.slug,
  publicDomain: workspaces.publicDomain,
  marketingDomain: workspaces.marketingDomain,
  confirmRedirectUrl: workspaces.confirmRedirectUrl,
  transactionalFrom: workspaces.transactionalFrom,
  transactionalReplyTo: workspaces.transactionalReplyTo,
  marketingFrom: workspaces.marketingFrom,
  marketingReplyTo: workspaces.marketingReplyTo,
  branding: workspaces.branding,
  layoutKey: workspaces.layoutKey,
  createdAt: workspaces.createdAt,
  updatedAt: workspaces.updatedAt,
}
const HAS_ICON = sql<boolean>`(${workspaces.icon} is not null or ${workspaces.favicon} is not null)`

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

  return requireRow(
    await db
      .insert(workspaces)
      .values({ name: trimmedName, slug: workspaceSlug })
      .returning(WORKSPACE_SELECT),
  )
}

type SenderChanges = Partial<
  Pick<
    typeof workspaces.$inferSelect,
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

/** An empty patch must leave updatedAt alone and still check the sender has not changed. */
async function saveWorkspace(
  where: SQL | undefined,
  changes: Partial<typeof workspaces.$inferInsert>,
) {
  if (!where) throw new Error("Missing workspace condition")
  if (Object.values(changes).every(value => value === undefined)) {
    return await db.select(WORKSPACE_SELECT).from(workspaces).where(where)
  }
  return await db.update(workspaces).set(changes).where(where).returning(WORKSPACE_SELECT)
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

  const changes = {
    name: trimmedName,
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
  }
  return requireRow(await saveWorkspace(eq(workspaces.id, id), changes))
}

interface ListWorkspacesOptions {
  onlyId?: string
}

export async function listWorkspaces({ onlyId }: ListWorkspacesOptions = {}) {
  return await db
    .select({ ...WORKSPACE_SELECT, hasIcon: HAS_ICON })
    .from(workspaces)
    .where(onlyId === undefined ? undefined : eq(workspaces.id, onlyId))
    .orderBy(workspaces.name)
}

/** The workspace a reference names, by id or by slug, or undefined. */
export async function findWorkspace(reference: string) {
  const [workspace] = await db
    .select(WORKSPACE_SELECT)
    .from(workspaces)
    .where(or(eq(workspaces.id, reference), eq(workspaces.slug, reference)))
    .limit(1)
  return workspace
}

export async function findWorkspaceBySlug(slug: string) {
  const [workspace] = await db
    .select(WORKSPACE_SELECT)
    .from(workspaces)
    .where(eq(workspaces.slug, slug))
  return workspace
}

export async function findWorkspaceByHost(host: string) {
  const [workspace] = await db
    .select(WORKSPACE_SELECT)
    .from(workspaces)
    .where(or(eq(workspaces.publicDomain, host), eq(workspaces.marketingDomain, host)))
    .limit(1)
  return workspace
}

export async function findWorkspaceTokenSecret(id: string) {
  const [workspace] = await db
    .select({ tokenSecret: workspaces.tokenSecret })
    .from(workspaces)
    .where(eq(workspaces.id, id))
  return workspace?.tokenSecret
}

export async function listWorkspacesMissingFavicon() {
  const { id, transactionalFrom, marketingFrom, favicon } = workspaces
  return await db
    .select({ id, transactionalFrom, marketingFrom })
    .from(workspaces)
    .where(and(isNull(favicon), or(isNotNull(transactionalFrom), isNotNull(marketingFrom))))
}

export async function findWorkspaceIcon(id: string) {
  const { icon, favicon, updatedAt } = workspaces
  const [workspace] = await db
    .select({ icon, favicon, updatedAt })
    .from(workspaces)
    .where(eq(workspaces.id, id))
  return workspace ?? null
}

export async function getWorkspaceIconStatus(id: string) {
  const [status] = await db
    .select({ hasIcon: HAS_ICON, hasCustomIcon: sql<boolean>`${workspaces.icon} is not null` })
    .from(workspaces)
    .where(eq(workspaces.id, id))
  return status ?? { hasIcon: false, hasCustomIcon: false }
}

/** Save the sender and its favicon together unless a sender changed during the download. */
export async function updateWorkspaceSenders(
  workspace: Pick<typeof workspaces.$inferSelect, "id" | "transactionalFrom" | "marketingFrom">,
  data: SenderChanges & { favicon?: Uint8Array<ArrayBuffer> | null },
) {
  const { id, transactionalFrom, marketingFrom } = workspace
  const where = and(
    eq(workspaces.id, id),
    sql`${workspaces.transactionalFrom} is not distinct from ${transactionalFrom}`,
    sql`${workspaces.marketingFrom} is not distinct from ${marketingFrom}`,
  )
  const [saved] = await saveWorkspace(where, data)
  return saved
}
