import { API_KEY_SCOPES, isAgentGrantable } from "@chute/core/api-keys"
import { createApiKey } from "./api-keys"
import { db } from "./index"
import { createWorkspace, findWorkspaceBySlug } from "./workspaces"

/**
 * Seeds a local database: one workspace with a sender per stream, a public domain, a marketing
 * domain and two topics, and one API key holding every scope an agent may hold. The token is printed once and never stored.
 * Each run adds another key to the same workspace, so a lost token is replaced by running the
 * script again.
 */

const WORKSPACE_NAME = "Local"
const WORKSPACE_SLUG = "local"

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

const existing =
  (await findWorkspaceBySlug(WORKSPACE_SLUG)) ??
  (await createWorkspace({ name: WORKSPACE_NAME, slug: WORKSPACE_SLUG }))

const workspace = await db.workspace.update({
  where: { id: existing.id },
  data: {
    transactionalFrom: existing.transactionalFrom ?? WORKSPACE_SENDER,
    marketingFrom: existing.marketingFrom ?? WORKSPACE_MARKETING_SENDER,
    publicDomain: existing.publicDomain ?? WORKSPACE_PUBLIC_DOMAIN,
    marketingDomain: existing.marketingDomain ?? WORKSPACE_MARKETING_DOMAIN,
  },
})

await db.topic.createMany({
  data: TOPICS.map(topic => ({ ...topic, workspaceId: workspace.id })),
  skipDuplicates: true,
})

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

await db.$disconnect()
