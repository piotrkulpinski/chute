import { expect } from "bun:test"
import { getErrorMessage } from "@underpin/utils"
import { and, eq, isNull } from "drizzle-orm"
import { isUniqueViolation } from "./errors"
import { db } from "./index"
import { suppressions, workspaces } from "./schema"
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
      await db
        .delete(suppressions)
        .where(
          and(isNull(suppressions.workspaceId), eq(suppressions.sourceWorkspaceId, workspace.id)),
        )
      await db.delete(workspaces).where(eq(workspaces.id, workspace.id))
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

export async function expectUniqueViolation(write: Promise<unknown>) {
  const error = await write.catch((caught: unknown) => caught)
  expect(isUniqueViolation(error)).toBe(true)
}
