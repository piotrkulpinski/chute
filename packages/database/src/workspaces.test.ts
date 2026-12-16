import { describe, expect, test } from "bun:test"
import { eq } from "drizzle-orm"
import { db } from "./index"
import { workspaces } from "./schema"
import { skipWithoutPostgres } from "./test-postgres"
import { createTestWorkspace, findRejection, expectUniqueViolation } from "./test-workspace"
import {
  createWorkspace,
  findWorkspace,
  findWorkspaceByHost,
  findWorkspaceBySlug,
  listWorkspaces,
  updateWorkspace,
  updateWorkspaceSenders,
} from "./workspaces"

describe.skipIf(skipWithoutPostgres)("workspaces", () => {
  test("creates a workspace with a prefixed id", async () => {
    await using fixture = await createTestWorkspace()

    expect(fixture.workspace.id).toMatch(/^ws_/)
    expect(fixture.workspace).not.toHaveProperty("tokenSecret")
    expect(fixture.workspace).not.toHaveProperty("icon")
    expect(fixture.workspace).not.toHaveProperty("favicon")
    expect(await findWorkspaceBySlug(fixture.workspace.slug)).toEqual(fixture.workspace)
  })

  test("an empty patch leaves the workspace and its timestamp unchanged", async () => {
    await using fixture = await createTestWorkspace()
    const { workspace } = fixture
    expect(await updateWorkspace({ id: workspace.id })).toEqual(workspace)
    expect(await updateWorkspaceSenders(workspace, { marketingFrom: undefined })).toEqual(workspace)
    const stale = { ...workspace, marketingFrom: "old@example.com" }
    expect(await updateWorkspaceSenders(stale, {})).toBeUndefined()
  })

  test("finds a workspace by its id or its slug", async () => {
    await using fixture = await createTestWorkspace()

    expect(await findWorkspace(fixture.workspace.id)).toEqual(fixture.workspace)
    expect(await findWorkspace(fixture.workspace.slug)).toEqual(fixture.workspace)
    expect(await findWorkspace("no-such-workspace")).toBeUndefined()
  })

  test("derives the slug from the name when none is given", async () => {
    const name = `Slug ${crypto.randomUUID()}`
    const workspace = await createWorkspace({ name })

    try {
      expect(workspace.slug).toBe(name.toLowerCase().replaceAll(" ", "-"))
    } finally {
      await db.delete(workspaces).where(eq(workspaces.id, workspace.id))
    }
  })

  test("refuses an invalid slug, a taken slug and an empty name", async () => {
    await using fixture = await createTestWorkspace()

    expect(await findRejection(createWorkspace({ name: "Bad", slug: "Not Valid" }))).toContain(
      '"Not Valid" is not a valid workspace slug',
    )
    await expectUniqueViolation(createWorkspace({ name: "Taken", slug: fixture.workspace.slug }))
    expect(await findRejection(createWorkspace({ name: "  " }))).toContain("needs a name")
  })

  test("lists every workspace or only the requested one", async () => {
    await using first = await createTestWorkspace()
    await using second = await createTestWorkspace()

    const updated = await updateWorkspace({
      id: first.workspace.id,
      name: "Another workspace",
      branding: { name: "Example" },
      icon: new Uint8Array([1]),
    })
    const ids = (await listWorkspaces()).map(workspace => workspace.id)
    expect(ids).toContain(updated.id)
    expect(ids.indexOf(second.workspace.id)).toBeGreaterThan(ids.indexOf(updated.id))

    const limited = await listWorkspaces({ onlyId: updated.id })
    expect(limited).toStrictEqual([{ ...updated, hasIcon: true }])
  })

  test("renames a workspace and changes its slug", async () => {
    await using fixture = await createTestWorkspace()
    const slug = `renamed-${crypto.randomUUID()}`

    const workspace = await updateWorkspace({ id: fixture.workspace.id, name: " Renamed ", slug })

    expect(workspace).toMatchObject({ name: "Renamed", slug })
  })

  test("refuses an empty name, an invalid slug and a taken slug on update", async () => {
    await using fixture = await createTestWorkspace()
    await using other = await createTestWorkspace()
    const { id } = fixture.workspace

    expect(await findRejection(updateWorkspace({ id, name: " " }))).toContain("needs a name")
    expect(await findRejection(updateWorkspace({ id, slug: "Not Valid" }))).toContain(
      "not a valid workspace slug",
    )
    await expectUniqueViolation(updateWorkspace({ id, slug: other.workspace.slug }))
  })

  test("sets, finds and clears a public domain and a confirmation redirect", async () => {
    await using fixture = await createTestWorkspace()
    const publicDomain = `${fixture.workspace.slug}.news.example.com`

    const updated = await updateWorkspace({
      id: fixture.workspace.id,
      publicDomain,
      confirmRedirectUrl: "https://example.com/thanks",
    })

    expect(updated).toMatchObject({
      publicDomain,
      confirmRedirectUrl: "https://example.com/thanks",
    })
    expect((await findWorkspaceByHost(publicDomain))?.id).toBe(fixture.workspace.id)

    await updateWorkspace({
      id: fixture.workspace.id,
      publicDomain: null,
      confirmRedirectUrl: null,
    })

    expect(await findWorkspaceByHost(publicDomain)).toBeUndefined()
  })

  test("refuses an invalid public domain, a taken one and a redirect that is not HTTPS", async () => {
    await using first = await createTestWorkspace()
    await using second = await createTestWorkspace()
    const publicDomain = `${first.workspace.slug}.news.example.com`
    await updateWorkspace({ id: first.workspace.id, publicDomain })

    expect(
      await findRejection(
        updateWorkspace({ id: second.workspace.id, publicDomain: "https://x.co" }),
      ),
    ).toContain("not a valid public domain")
    await expectUniqueViolation(updateWorkspace({ id: second.workspace.id, publicDomain }))
    expect(
      await findRejection(
        updateWorkspace({ id: second.workspace.id, confirmRedirectUrl: "http://example.com" }),
      ),
    ).toContain("not an HTTPS URL")
  })

  test("finds a workspace by its marketing domain and clears it", async () => {
    await using fixture = await createTestWorkspace()
    const marketingDomain = `${fixture.workspace.slug}.marketing.example.com`

    const updated = await updateWorkspace({
      id: fixture.workspace.id,
      marketingDomain,
      marketingFrom: "Example News <news@news.example.com>",
      marketingReplyTo: "hello@example.com",
      transactionalFrom: "Example <hello@example.com>",
    })

    expect(updated).toMatchObject({
      marketingDomain,
      marketingFrom: "Example News <news@news.example.com>",
      marketingReplyTo: "hello@example.com",
      transactionalFrom: "Example <hello@example.com>",
      transactionalReplyTo: null,
    })
    expect((await findWorkspaceByHost(marketingDomain))?.id).toBe(fixture.workspace.id)

    await updateWorkspace({ id: fixture.workspace.id, marketingDomain: null, marketingFrom: null })

    expect(await findWorkspaceByHost(marketingDomain)).toBeUndefined()
    expect((await findWorkspace(fixture.workspace.id))?.marketingFrom).toBeNull()
  })

  test("refuses an invalid or taken marketing domain", async () => {
    await using first = await createTestWorkspace()
    await using second = await createTestWorkspace()
    const marketingDomain = `${first.workspace.slug}.marketing.example.com`
    await updateWorkspace({ id: first.workspace.id, marketingDomain })

    expect(
      await findRejection(updateWorkspace({ id: second.workspace.id, marketingDomain: "x" })),
    ).toContain("not a valid public domain")
    await expectUniqueViolation(updateWorkspace({ id: second.workspace.id, marketingDomain }))
  })
})
