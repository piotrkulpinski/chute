import type { BlockAction, BlockKind } from "./generated/client/enums"
import { db } from "./index"

/**
 * Account-wide rows for one test: a block or an allow, a disposable domain and a unique domain to put them on.
 * They belong to no workspace, so deleting a test workspace leaves them: each helper deletes its
 * row when the test ends. Every worktree shares the database, so a test names a domain of its
 * own.
 */

/** A domain no other test uses, under `.example`, which RFC 2606 reserves. */
export function createTestDomain() {
  return `${crypto.randomUUID()}.example`
}

/** Blocks or allows the value for the length of the test. */
export async function createTestBlock(
  kind: BlockKind,
  value: string,
  action: BlockAction = "block",
) {
  const block = await db.block.create({ data: { action, kind, value } })

  return {
    block,
    [Symbol.asyncDispose]: async () => {
      await db.block.deleteMany({ where: { id: block.id } })
    },
  }
}

/** Lists the domain as disposable for the length of the test. */
export async function createTestDisposableDomain(domain = createTestDomain()) {
  await db.disposableDomain.create({ data: { domain } })

  return {
    domain,
    [Symbol.asyncDispose]: async () => {
      await db.disposableDomain.deleteMany({ where: { domain } })
    },
  }
}
