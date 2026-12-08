import { createWorkspace, findWorkspaceBySlug } from "./workspaces"

const WORKSPACE_NAME = "Local"
const WORKSPACE_SLUG = "local"

/** The `local` workspace the seed scripts fill, created on their first run. */
export async function getLocalWorkspace() {
  return (
    (await findWorkspaceBySlug(WORKSPACE_SLUG)) ??
    (await createWorkspace({ name: WORKSPACE_NAME, slug: WORKSPACE_SLUG }))
  )
}
