import { expect, test } from "bun:test"
import { findWorkspaceIconUrl } from "~/lib/workspace-icons"

test("only saved images get a URL so initials appear immediately", () => {
  const workspace = { id: "ws_example", updatedAt: new Date(1234) }
  expect(findWorkspaceIconUrl({ ...workspace, hasIcon: false })).toBeUndefined()
  expect(findWorkspaceIconUrl({ ...workspace, hasIcon: true })).toBe(
    "/api/workspaces/ws_example/icon?v=1234",
  )
})
