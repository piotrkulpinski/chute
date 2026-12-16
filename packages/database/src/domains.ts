import { and, eq } from "drizzle-orm"
import { db } from "./index"
import { domains } from "./schema"

export async function listVerifiedTransactionalDomains(workspaceId: string) {
  const rows = await db
    .select({ name: domains.name })
    .from(domains)
    .where(
      and(
        eq(domains.workspaceId, workspaceId),
        eq(domains.stream, "transactional"),
        eq(domains.identityStatus, "success"),
      ),
    )
  return rows.map(domain => domain.name.toLowerCase())
}
