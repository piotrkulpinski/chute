import { db } from "./index"

/** The names of the workspace's transactional domains SES has verified, lowercased. */
export async function listVerifiedTransactionalDomains(workspaceId: string) {
  const domains = await db.domain.findMany({
    where: { workspaceId, stream: "transactional", identityStatus: "success" },
    select: { name: true },
  })

  return domains.map(domain => domain.name.toLowerCase())
}
