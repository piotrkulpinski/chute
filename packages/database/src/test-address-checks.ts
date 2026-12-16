import { eq } from "drizzle-orm"
import type { BlockAction, BlockKind } from "./enums"
import { db } from "./index"
import { blocks, disposableDomains } from "./schema"
import { insertTestRow } from "./test-rows"

/**
 * Account-wide rows for one test: a block or an allow, a disposable domain and a unique domain to
 * put them on. They belong to no workspace, so deleting a test workspace leaves them: each helper
 * deletes its row when the test ends. Every worktree shares the database, so a test names a
 * domain of its own.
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
  const block = await insertTestRow(blocks, { action, kind, value })

  return {
    block,
    [Symbol.asyncDispose]: async () => {
      await db.delete(blocks).where(eq(blocks.id, block.id))
    },
  }
}

/** Lists the domain as disposable for the length of the test. */
export async function createTestDisposableDomain(domain = createTestDomain()) {
  await db.insert(disposableDomains).values({ domain })

  return {
    domain,
    [Symbol.asyncDispose]: async () => {
      await db.delete(disposableDomains).where(eq(disposableDomains.domain, domain))
    },
  }
}
