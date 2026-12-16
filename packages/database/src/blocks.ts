import { isDomainListed } from "@chute/core/address-checks"
import { findEmailDomain, normalizeEmail } from "@chute/core/email"
import { getPagination, getParentDomains } from "@underpin/utils"
import { and, desc, eq, inArray, like, or } from "drizzle-orm"
import type { BlockAction, BlockKind } from "./enums"
import { db, requireRow, type DatabaseClient } from "./index"
import type { PageOptions } from "./pagination"
import { blocks } from "./schema"
import { escapeLikePattern, matchesAnyText } from "./search"

/**
 * The queries for the account's blocks and allows: addresses and domains no workspace sends to,
 * and ones that pass the disposable domain check. Both are account-wide, so neither has a
 * workspace.
 */

interface ListBlocksOptions extends PageOptions {
  action?: BlockAction
  /** Part of the address or the domain. */
  query?: string
  kinds?: BlockKind[]
}

interface CreateBlockOptions {
  action: BlockAction
  kind: BlockKind
  /** Normalized already, by `parseBlockValue` from `@chute/core/address-checks`. */
  value: string
  note?: string
  /** The person who adds it. Left out for an API key. */
  userId?: string
}

/** The rows of the action that name these addresses, their domains or a parent domain. */
function buildMatchWhere(action: BlockAction, emails: readonly string[]) {
  const domains = new Set<string>()
  for (const email of emails) {
    const domain = findEmailDomain(email)
    if (domain !== undefined) {
      for (const candidate of getParentDomains(domain)) domains.add(candidate)
    }
  }

  return and(
    eq(blocks.action, action),
    or(
      and(eq(blocks.kind, "address"), matchesAnyText(blocks.value, emails)),
      and(eq(blocks.kind, "domain"), matchesAnyText(blocks.value, [...domains])),
    ),
  )
}

/**
 * The addresses among these that a row of the action covers, by their own row or one on their
 * domain or a parent domain. Expects normalized addresses. Runs inside the caller's transaction
 * when it passes one.
 */
export async function getMatchedEmails(
  action: BlockAction,
  emails: readonly string[],
  client: DatabaseClient = db,
) {
  if (emails.length === 0) return new Set<string>()

  const rows = await client
    .select({ kind: blocks.kind, value: blocks.value })
    .from(blocks)
    .where(buildMatchWhere(action, emails))
  const addresses = new Set(
    rows.filter(block => block.kind === "address").map(block => block.value),
  )
  const domains = new Set(rows.filter(block => block.kind === "domain").map(block => block.value))

  return new Set(
    emails.filter(email => {
      if (addresses.has(email)) return true

      const domain = findEmailDomain(email)
      return domain !== undefined && isDomainListed(domain, domains)
    }),
  )
}

/** Whether a block covers the address. */
export async function isBlocked(email: string, client: DatabaseClient = db) {
  const normalized = normalizeEmail(email)
  return (await getMatchedEmails("block", [normalized], client)).has(normalized)
}

/**
 * The account's blocks and allows, newest first, one page at a time, with how many match across
 * every page.
 */
export async function listBlocks({ query, action, kinds, page, perPage }: ListBlocksOptions) {
  const term = query?.trim()
  const where = and(
    term ? like(blocks.value, `%${escapeLikePattern(normalizeEmail(term))}%`) : undefined,
    action ? eq(blocks.action, action) : undefined,
    kinds?.length ? inArray(blocks.kind, kinds) : undefined,
  )
  const { skip, take } = getPagination({ page, perPage })
  const [data, total] = await Promise.all([
    db
      .select()
      .from(blocks)
      .where(where)
      .orderBy(desc(blocks.createdAt), desc(blocks.id))
      .limit(take)
      .offset(skip),
    db.$count(blocks, where),
  ])

  return { data, total }
}

/**
 * Blocks or allows an address or a domain for every workspace. A value the action already covers
 * keeps its row, and its note unless this call sends one. `created` says whether the row is new.
 */
export async function createBlock({ action, kind, value, note, userId }: CreateBlockOptions) {
  const [created] = await db
    .insert(blocks)
    .values({ action, kind, value, note, createdById: userId })
    .onConflictDoNothing({ target: [blocks.action, blocks.kind, blocks.value] })
    .returning()
  if (created) return { block: created, created: true }

  const match = and(eq(blocks.action, action), eq(blocks.kind, kind), eq(blocks.value, value))
  const rows =
    note === undefined
      ? await db.select().from(blocks).where(match)
      : await db.update(blocks).set({ note }).where(match).returning()

  return { block: requireRow(rows), created: false }
}

/** Removes a block or an allow. Undefined when it is gone. */
export async function removeBlock(id: string) {
  const [block] = await db.delete(blocks).where(eq(blocks.id, id)).returning()
  return block
}
