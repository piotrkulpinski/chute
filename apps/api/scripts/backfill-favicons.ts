import { findWorkspaceSenderDomain } from "@chute/core/workspaces"
import { db } from "@chute/database"
import { listWorkspacesMissingFavicon, updateWorkspaceSenders } from "@chute/database/workspaces"
import { fetchWorkspaceFavicon } from "../src/lib/workspace-icon"

const workspaces = await listWorkspacesMissingFavicon()
let saved = 0
for (const workspace of workspaces) {
  const favicon = await fetchWorkspaceFavicon(findWorkspaceSenderDomain(workspace))
  if (favicon && (await updateWorkspaceSenders(workspace, { favicon }))) saved++
}

console.info(`Workspaces checked: ${workspaces.length}. Favicons saved: ${saved}.`)
await db.$disconnect()
