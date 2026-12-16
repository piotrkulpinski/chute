import { describe, expect, test } from "bun:test"
import { db, requireRow } from "@chute/database"
import { sessions, workspaces } from "@chute/database/schema"
import { skipWithoutPostgres } from "@chute/database/test-postgres"
import { createTestWorkspace } from "@chute/database/test-workspace"
import { eq } from "drizzle-orm"
import { requestApp, signUpTestPerson } from "../test-api"
import { isSignUpAllowed } from "./auth"

describe("isSignUpAllowed", () => {
  test("lets only listed addresses in when a list is set, in any stage", () => {
    const allowedEmails = ["owner@example.com"]

    expect(isSignUpAllowed("Owner@Example.com", { allowedEmails, nodeEnv: "production" })).toBe(
      true,
    )
    expect(isSignUpAllowed("other@example.com", { allowedEmails, nodeEnv: "development" })).toBe(
      false,
    )
  })

  test("without a list, opens only development and the tests", () => {
    expect(isSignUpAllowed("a@example.com", { nodeEnv: "development" })).toBe(true)
    expect(isSignUpAllowed("a@example.com", { nodeEnv: "test" })).toBe(true)

    for (const nodeEnv of ["production", "staging", "prod", undefined]) {
      expect(isSignUpAllowed("a@example.com", { nodeEnv })).toBe(false)
    }
  })
})

describe.skipIf(skipWithoutPostgres)("sign-in", () => {
  test("creates a person with a prefixed id and a session cookie", async () => {
    await using person = await signUpTestPerson()

    expect(person.response.status).toBe(200)
    expect(person.user.id).toMatch(/^user_/)
    expect(person.cookie).toContain("better-auth.session_token=")

    const session = requireRow(
      await db.select().from(sessions).where(eq(sessions.userId, person.user.id)).limit(1),
    )
    expect(session.id).toMatch(/^sess_/)
  })

  test("lets a session call /rpc with the CSRF header, and only then", async () => {
    await using person = await signUpTestPerson()
    await using fixture = await createTestWorkspace()
    const input = { json: { workspace: fixture.workspace.slug } }

    const call = await requestApp("/rpc/workspaces/get", {
      method: "POST",
      headers: { cookie: person.cookie, "x-csrf-token": "orpc" },
      body: input,
    })
    expect(call.status).toBe(200)
    expect(await call.json()).toMatchObject({ json: { id: fixture.workspace.id } })

    const forged = await requestApp("/rpc/workspaces/get", {
      method: "POST",
      headers: { cookie: person.cookie },
      body: input,
    })
    expect(forged.status).toBe(403)
  })

  test("ignores a session on /v1, which takes an API key alone", async () => {
    await using person = await signUpTestPerson()

    const response = await requestApp("/v1/workspaces", { headers: { cookie: person.cookie } })

    expect(response.status).toBe(401)
  })

  test("lets a person create a workspace and a key holding any scope", async () => {
    await using person = await signUpTestPerson()
    const slug = `test-${crypto.randomUUID()}`
    const headers = { cookie: person.cookie, "x-csrf-token": "orpc" }

    const created = await requestApp("/rpc/workspaces/create", {
      method: "POST",
      headers,
      body: { json: { name: "Created", slug } },
    })
    expect(created.status).toBe(200)

    try {
      const key = await requestApp("/rpc/apiKeys/create", {
        method: "POST",
        headers,
        body: { json: { workspace: slug, name: "Approver", scopes: ["broadcasts:approve"] } },
      })
      expect(await key.json()).toMatchObject({
        json: { apiKey: { createdById: person.user.id, scopes: ["broadcasts:approve"] } },
      })

      const taken = await requestApp("/rpc/workspaces/create", {
        method: "POST",
        headers,
        body: { json: { name: "Again", slug } },
      })
      expect(taken.status).toBe(409)
    } finally {
      await db.delete(workspaces).where(eq(workspaces.slug, slug))
    }
  })
})
