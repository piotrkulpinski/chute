import { describe, expect, test } from "bun:test"
import { db, requireRow } from "@chute/database"
import { contacts, suppressionRemovals, suppressions } from "@chute/database/schema"
import { skipWithoutPostgres } from "@chute/database/test-postgres"
import { createTestWorkspace } from "@chute/database/test-workspace"
import { eq } from "drizzle-orm"
import { createTestKey, requestApp, requestRpc, signUpTestPerson } from "../test-api"

interface SuppressionBody {
  id: string
  email: string
  reason: string
  note: string | null
  eventId: string | null
}

interface SuppressionsBody {
  data: SuppressionBody[]
  total: number
}

/** Posts a suppression as an API key. */
async function postSuppression(workspace: string, token: string, body: Record<string, unknown>) {
  return await requestApp(`/v1/workspaces/${workspace}/suppressions`, {
    method: "POST",
    token,
    body,
  })
}

/** A workspace with a bounced contact and its suppression. */
async function createFixture() {
  return await createTestWorkspace(async fixture => {
    const workspaceId = fixture.workspace.id
    await db
      .insert(contacts)
      .values({ workspaceId, email: "reader@example.com", status: "bounced" })
    const suppression = requireRow(
      await db
        .insert(suppressions)
        .values({ workspaceId, email: "reader@example.com", reason: "bounce" })
        .returning(),
    )

    return { ...fixture, suppression }
  })
}

describe.skipIf(skipWithoutPostgres)("suppressions", () => {
  test("refuses an API key the removal, whatever its scopes, and keeps the suppression", async () => {
    await using fixture = await createFixture()
    const { token } = await createTestKey(fixture.workspace.id, ["admin", "contacts", "send"])

    const response = await requestApp(
      `/v1/workspaces/${fixture.workspace.slug}/suppressions/${fixture.suppression.id}/remove`,
      { method: "POST", token, body: { note: "Fixed" } },
    )

    expect(response.status).toBe(403)
    expect(await db.$count(suppressions, eq(suppressions.workspaceId, fixture.workspace.id))).toBe(
      1,
    )
  })

  test("refuses a removal without a reason", async () => {
    await using fixture = await createFixture()
    await using person = await signUpTestPerson()

    const response = await requestRpc("suppressions/remove", person.cookie, {
      workspace: fixture.workspace.id,
      id: fixture.suppression.id,
      note: "  ",
    })

    expect(response.status).toBe(400)
    expect(await db.$count(suppressions, eq(suppressions.workspaceId, fixture.workspace.id))).toBe(
      1,
    )
    expect(
      await db.$count(
        suppressionRemovals,
        eq(suppressionRemovals.workspaceId, fixture.workspace.id),
      ),
    ).toBe(0)
  })

  test("removes the suppression for a signed-in person and logs who and why", async () => {
    await using fixture = await createFixture()
    await using person = await signUpTestPerson()

    const response = await requestRpc("suppressions/remove", person.cookie, {
      workspace: fixture.workspace.id,
      id: fixture.suppression.id,
      note: "Mailbox fixed",
    })

    expect(response.status).toBe(200)
    expect(await db.$count(suppressions, eq(suppressions.workspaceId, fixture.workspace.id))).toBe(
      0,
    )
    expect(
      await db
        .select()
        .from(suppressionRemovals)
        .where(eq(suppressionRemovals.workspaceId, fixture.workspace.id)),
    ).toEqual([
      expect.objectContaining({
        email: "reader@example.com",
        suppressionReason: "bounce",
        note: "Mailbox fixed",
        removedById: person.user.id,
      }),
    ])
  })

  test("lists and searches the suppressions for a key with the contacts scope", async () => {
    await using fixture = await createFixture()
    const { token } = await createTestKey(fixture.workspace.id, ["contacts"])
    const path = `/v1/workspaces/${fixture.workspace.slug}/suppressions`

    const all = await requestApp(path, { token })
    const missed = await requestApp(`${path}?query=other&reason=bounce`, { token })

    expect(((await all.json()) as SuppressionsBody).data).toEqual([
      expect.objectContaining({ email: "reader@example.com", reason: "bounce" }),
    ])
    expect((await missed.json()) as SuppressionsBody).toEqual({ data: [], total: 0 })
  })

  test("refuses to create a suppression for a key without the admin scope", async () => {
    await using fixture = await createTestWorkspace()
    const { token } = await createTestKey(fixture.workspace.id, ["contacts", "send"])

    const response = await postSuppression(fixture.workspace.slug, token, {
      email: "reader@example.com",
      reason: "complaint",
    })

    expect(response.status).toBe(403)
    expect(await db.$count(suppressions, eq(suppressions.workspaceId, fixture.workspace.id))).toBe(
      0,
    )
  })

  test("refuses to create a suppression in another workspace", async () => {
    await using fixture = await createTestWorkspace()
    await using other = await createTestWorkspace()
    const { token } = await createTestKey(fixture.workspace.id, ["admin"])

    const response = await postSuppression(other.workspace.slug, token, {
      email: "reader@example.com",
      reason: "bounce",
    })

    expect(response.status).toBe(404)
    expect(await db.$count(suppressions, eq(suppressions.workspaceId, other.workspace.id))).toBe(0)
  })

  test("refuses an invalid address, a manual reason and an empty note", async () => {
    await using fixture = await createTestWorkspace()
    const { token } = await createTestKey(fixture.workspace.id, ["admin"])
    const workspace = fixture.workspace.slug

    const responses = await Promise.all([
      postSuppression(workspace, token, { email: "not an address", reason: "bounce" }),
      postSuppression(workspace, token, { email: "reader@example.com", reason: "manual" }),
      postSuppression(workspace, token, { email: "reader@example.com" }),
      postSuppression(workspace, token, {
        email: "reader@example.com",
        reason: "bounce",
        note: " ",
      }),
    ])

    expect(responses.map(response => response.status)).toEqual([400, 400, 400, 400])
    expect(await db.$count(suppressions, eq(suppressions.workspaceId, fixture.workspace.id))).toBe(
      0,
    )
  })

  test("answers 201 with a new suppression, lowercased, and 200 with it on a repeat", async () => {
    await using fixture = await createTestWorkspace()
    const { token } = await createTestKey(fixture.workspace.id, ["admin"])
    const body = { email: "Reader@Example.com", reason: "bounce", note: "Legacy import" }

    const created = await postSuppression(fixture.workspace.slug, token, body)
    const repeated = await postSuppression(fixture.workspace.slug, token, body)
    const createdBody = (await created.json()) as SuppressionBody

    expect(created.status).toBe(201)
    expect(createdBody).toMatchObject({
      email: "reader@example.com",
      reason: "bounce",
      note: "Legacy import",
      eventId: null,
      workspaceId: null,
      sourceWorkspaceId: fixture.workspace.id,
    })
    expect(repeated.status).toBe(200)
    expect((await repeated.json()) as SuppressionBody).toEqual(createdBody)
    expect(
      await db.$count(suppressions, eq(suppressions.sourceWorkspaceId, fixture.workspace.id)),
    ).toBe(1)
  })

  test("lists the suppression it created, with no note when none was sent", async () => {
    await using fixture = await createTestWorkspace()
    const { token } = await createTestKey(fixture.workspace.id, ["admin"])

    await postSuppression(fixture.workspace.slug, token, {
      email: "reader@example.com",
      reason: "complaint",
    })
    const listed = await requestApp(`/v1/workspaces/${fixture.workspace.slug}/suppressions`, {
      token: (await createTestKey(fixture.workspace.id, ["contacts"])).token,
    })

    expect(((await listed.json()) as SuppressionsBody).data).toEqual([
      expect.objectContaining({ email: "reader@example.com", reason: "complaint", note: null }),
    ])
  })
})
