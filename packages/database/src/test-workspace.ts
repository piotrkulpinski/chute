import { getErrorMessage } from "@underpin/utils"
import { db } from "./index"
import { createWorkspace } from "./workspaces"

type Workspace = Awaited<ReturnType<typeof createWorkspace>>

interface TestWorkspace {
  workspace: Workspace
  [Symbol.asyncDispose]: () => Promise<void>
}

/**
 * A workspace for one test, under a unique slug, since every worktree shares the local
 * database. Deleting it cascades to every row the test wrote under it. An account-wide
 * suppression outlives a deleted workspace, so the ones this workspace added go first.
 *
 * A helper that adds rows to the workspace passes them as `setup`, which receives the fixture
 * and returns what the helper returns. When `setup` throws, the workspace is deleted before the
 * error goes on, since the test never received anything to dispose of.
 */
export async function createTestWorkspace(): Promise<TestWorkspace>
export async function createTestWorkspace<T>(
  setup: (fixture: TestWorkspace) => Promise<T>,
): Promise<T>
export async function createTestWorkspace<T>(setup?: (fixture: TestWorkspace) => Promise<T>) {
  const workspace = await createWorkspace({
    name: "Test workspace",
    slug: `test-${crypto.randomUUID()}`,
  })

  const fixture: TestWorkspace = {
    workspace,
    [Symbol.asyncDispose]: async () => {
      await db.suppression.deleteMany({
        where: { workspaceId: null, sourceWorkspaceId: workspace.id },
      })
      await db.workspace.delete({ where: { id: workspace.id } })
    },
  }

  if (!setup) return fixture

  try {
    return await setup(fixture)
  } catch (error) {
    await fixture[Symbol.asyncDispose]()
    throw error
  }
}

/**
 * The message a promise rejects with, or undefined when it resolves. Bun types `rejects` as
 * synchronous, so awaiting it fails the type-aware lint.
 */
export async function findRejection(promise: Promise<unknown>) {
  return await promise.then(() => undefined, getErrorMessage)
}
