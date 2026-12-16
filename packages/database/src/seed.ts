import { API_KEY_SCOPES, isAgentGrantable } from "@chute/core/api-keys"
import { eq } from "drizzle-orm"
import { createApiKey } from "./api-keys"
import { db, pool, requireRow } from "./index"
import { topics, workspaces } from "./schema"
import { getLocalWorkspace } from "./seed-workspace"

/**
 * Seeds a local database: one workspace with a sender per stream, a public domain, a marketing
 * domain and two topics, and one API key holding every scope an agent may hold. The token is
 * printed once and never stored. Each run adds another key to the same workspace, so a lost
 * token is replaced by running the script again.
 */

// A reserved domain, so a local send never names a real sender. The fake transport takes it.
const WORKSPACE_SENDER = "Local <hello@example.com>"

const WORKSPACE_MARKETING_SENDER = "Local News <news@news.example.com>"

// A browser resolves every `*.localhost` host to this machine, so the public pages open at
// `http://news.localhost:<API_PORT>` and `http://marketing.localhost:<API_PORT>` without a hosts
// file.
const WORKSPACE_PUBLIC_DOMAIN = "news.localhost"
const WORKSPACE_MARKETING_DOMAIN = "marketing.localhost"

const TOPICS = [
  { key: "newsletter", name: "Newsletter", kind: "marketing", defaultSubscribed: false },
  {
    key: "product-updates",
    name: "Product updates",
    kind: "notification",
    defaultSubscribed: true,
  },
] as const

const existing = await getLocalWorkspace()

const workspace = requireRow(
  await db
    .update(workspaces)
    .set({
      transactionalFrom: existing.transactionalFrom ?? WORKSPACE_SENDER,
      marketingFrom: existing.marketingFrom ?? WORKSPACE_MARKETING_SENDER,
      publicDomain: existing.publicDomain ?? WORKSPACE_PUBLIC_DOMAIN,
      marketingDomain: existing.marketingDomain ?? WORKSPACE_MARKETING_DOMAIN,
    })
    .where(eq(workspaces.id, existing.id))
    .returning({
      id: workspaces.id,
      name: workspaces.name,
      slug: workspaces.slug,
      publicDomain: workspaces.publicDomain,
      marketingDomain: workspaces.marketingDomain,
    }),
)

await db
  .insert(topics)
  .values(TOPICS.map(topic => ({ ...topic, workspaceId: workspace.id })))
  .onConflictDoNothing()

const { apiKey, token } = await createApiKey({
  workspaceId: workspace.id,
  name: "Seed key",
  scopes: API_KEY_SCOPES.filter(isAgentGrantable),
})

console.log(`Workspace: ${workspace.name} (${workspace.slug}, ${workspace.id})`)
console.log(`Public pages: http://${workspace.publicDomain}:<API_PORT>`)
console.log(`Marketing pages: http://${workspace.marketingDomain}:<API_PORT>`)
console.log(`API key: ${apiKey.name} (${apiKey.id}), scopes ${apiKey.scopes.join(", ")}`)
console.log(`Token, shown once: ${token}`)

await pool.end()
