import { isDomainListed } from "@chute/core/address-checks"
import { findEmailDomain, normalizeEmail } from "@chute/core/email"
import { getPagination, getParentDomains } from "@underpin/utils"
import type { Prisma } from "./generated/client/client"
import type { BlockAction, BlockKind } from "./generated/client/enums"
import { db, type Transaction } from "./index"
import type { PageOptions } from "./pagination"
import { escapeLikePattern } from "./search"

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

const BLOCK_SELECT = {
  id: true,
  action: true,
  kind: true,
  value: true,
  note: true,
  createdAt: true,
  createdById: true,
} as const

/** The rows of the action that name these addresses, their domains or a parent domain. */
function getMatchWhere(action: BlockAction, emails: readonly string[]): Prisma.BlockWhereInput {
  const domains = new Set<string>()
  for (const email of emails) {
    const domain = findEmailDomain(email)
    if (domain !== undefined) {
      for (const candidate of getParentDomains(domain)) domains.add(candidate)
    }
  }

  return {
    action,
    OR: [
      { kind: "address", value: { in: [...emails] } },
      { kind: "domain", value: { in: [...domains] } },
    ],
  }
}

/**
 * The addresses among these that a row of the action covers, by their own row or one on their
 * domain or a parent domain. Expects normalized addresses. Runs inside the caller's transaction
 * when it passes one.
 */
export async function getMatchedEmails(
  action: BlockAction,
  emails: readonly string[],
  client: Transaction = db,
) {
  if (emails.length === 0) return new Set<string>()

  const blocks = await client.block.findMany({
    where: getMatchWhere(action, emails),
    select: { kind: true, value: true },
  })
  const addresses = new Set(
    blocks.filter(block => block.kind === "address").map(block => block.value),
  )
  const domains = new Set(blocks.filter(block => block.kind === "domain").map(block => block.value))

  return new Set(
    emails.filter(email => {
      if (addresses.has(email)) return true

      const domain = findEmailDomain(email)
      return domain !== undefined && isDomainListed(domain, domains)
    }),
  )
}

/** Whether a block covers the address. */
export async function isBlocked(email: string, client: Transaction = db) {
  const normalized = normalizeEmail(email)
  return (await getMatchedEmails("block", [normalized], client)).has(normalized)
}

/**
 * The account's blocks and allows, newest first, one page at a time, with how many match across
 * every page.
 */
export async function listBlocks({ query, action, kinds, page, perPage }: ListBlocksOptions) {
  const term = query?.trim()
  const where: Prisma.BlockWhereInput = {
    ...(term && { value: { contains: escapeLikePattern(normalizeEmail(term)) } }),
    ...(action && { action }),
    ...(kinds && kinds.length > 0 && { kind: { in: kinds } }),
  }

  const [data, total] = await Promise.all([
    db.block.findMany({
      where,
      select: BLOCK_SELECT,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      ...getPagination({ page, perPage }),
    }),
    db.block.count({ where }),
  ])

  return { data, total }
}

/**
 * Blocks or allows an address or a domain for every workspace. A value the action already covers
 * keeps its row, and its note unless this call sends one. `created` says whether the row is new.
 */
export async function createBlock({ action, kind, value, note, userId }: CreateBlockOptions) {
  const { count } = await db.block.createMany({
    data: [{ action, kind, value, note, createdById: userId }],
    skipDuplicates: true,
  })

  const block = await db.block.update({
    where: { action_kind_value: { action, kind, value } },
    data: count === 0 && note !== undefined ? { note } : {},
    select: BLOCK_SELECT,
  })

  return { block, created: count > 0 }
}

/** Removes a block or an allow. Undefined when it is gone. */
export async function removeBlock(id: string) {
  const block = await db.block.findUnique({ where: { id }, select: BLOCK_SELECT })
  if (!block) return

  const { count } = await db.block.deleteMany({ where: { id } })
  return count > 0 ? block : undefined
}
