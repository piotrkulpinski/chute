import { describe, expect, test } from "bun:test"
import { db } from "@chute/database"
import { createTestDomain } from "@chute/database/test-address-checks"
import { skipWithoutPostgres } from "@chute/database/test-postgres"
import { createTestWorkspace } from "@chute/database/test-workspace"
import { createTestKey, requestApp, signUpTestPerson } from "../test-api"

interface BlockBody {
  id: string
  action: string
  kind: string
  value: string
  note: string | null
  createdById: string | null
}

/** An admin key on a test workspace, which deletes the blocks it made when the test ends. */
async function createAdmin() {
  return await createTestWorkspace(async fixture => {
    const { token } = await createTestKey(fixture.workspace.id, ["admin"])
    const created: string[] = []

    async function postBlock(body: object) {
      const response = await requestApp("/v1/blocks", { method: "POST", token, body })
      const block = (await response.json()) as BlockBody
      if (response.ok) created.push(block.id)

      return { status: response.status, body: block }
    }

    return {
      ...fixture,
      token,
      postBlock,
      [Symbol.asyncDispose]: async () => {
        await db.block.deleteMany({ where: { id: { in: created } } })
        await fixture[Symbol.asyncDispose]()
      },
    }
  })
}

describe.skipIf(skipWithoutPostgres)("blocks", () => {
  test("blocks a domain with 201, normalized, and answers 200 with it on a repeat", async () => {
    await using admin = await createAdmin()
    const domain = createTestDomain()

    const created = await admin.postBlock({ kind: "domain", value: ` ${domain.toUpperCase()}` })
    const repeated = await admin.postBlock({ kind: "domain", value: domain, note: "Spam traps" })

    expect(created.status).toBe(201)
    expect(created.body).toMatchObject({ kind: "domain", value: domain, createdById: null })
    expect(repeated.status).toBe(200)
    expect(repeated.body).toMatchObject({ id: created.body.id, note: "Spam traps" })
  })

  test("answers 400 for a value that misses its kind", async () => {
    await using admin = await createAdmin()

    const domainAsAddress = await admin.postBlock({ kind: "address", value: "example.com" })
    const addressAsDomain = await admin.postBlock({ kind: "domain", value: "jane@example.com" })

    expect(domainAsAddress.status).toBe(400)
    expect(addressAsDomain.status).toBe(400)
  })

  test("lists blocks for any workspace's admin key, and refuses a key without the scope", async () => {
    await using admin = await createAdmin()
    await using other = await createTestWorkspace()
    const { token: otherAdmin } = await createTestKey(other.workspace.id, ["admin"])
    const { token: sender } = await createTestKey(other.workspace.id, ["send"])
    const address = `jane@${createTestDomain()}`
    await admin.postBlock({ kind: "address", value: address })

    const listed = await requestApp(`/v1/blocks?query=${address}`, { token: otherAdmin })
    const refused = await requestApp("/v1/blocks", { token: sender })

    expect(await listed.json()).toMatchObject({ total: 1, data: [{ value: address }] })
    expect(refused.status).toBe(403)
  })

  test("lets only a person allow a domain beside its block, and filters the list by action", async () => {
    await using admin = await createAdmin()
    await using person = await signUpTestPerson()
    const domain = createTestDomain()

    const blocked = await admin.postBlock({ kind: "domain", value: domain })
    const refused = await admin.postBlock({ action: "allow", kind: "domain", value: domain })
    const allowed = await requestApp("/rpc/blocks/create", {
      method: "POST",
      headers: { cookie: person.cookie, "x-csrf-token": "orpc" },
      body: { json: { action: "allow", kind: "domain", value: domain } },
    })
    const allows = await requestApp(`/v1/blocks?query=${domain}&action=allow`, {
      token: admin.token,
    })

    try {
      expect(blocked.body.action).toBe("block")
      expect(refused.status).toBe(403)
      expect(allowed.status).toBe(200)
      expect(await allows.json()).toMatchObject({
        total: 1,
        data: [{ action: "allow", kind: "domain", value: domain }],
      })
    } finally {
      await db.block.deleteMany({ where: { value: domain, action: "allow" } })
    }
  })

  test("blocks a send from every workspace", async () => {
    await using admin = await createAdmin()
    await using other = await createTestWorkspace()
    await db.workspace.update({
      where: { id: other.workspace.id },
      data: { transactionalFrom: "Other <team@example.com>" },
    })
    const { token } = await createTestKey(other.workspace.id, ["send"])
    const domain = createTestDomain()
    await admin.postBlock({ kind: "domain", value: domain })

    const response = await requestApp(`/v1/workspaces/${other.workspace.slug}/emails`, {
      method: "POST",
      token,
      body: { to: `jane@${domain}`, subject: "Hello", text: "Hello" },
    })

    expect(response.status).toBe(422)
    expect(await response.json()).toMatchObject({ data: { reason: "blocked" } })
  })

  test("refuses an API key the removal and lets a signed-in person remove a block", async () => {
    await using admin = await createAdmin()
    await using person = await signUpTestPerson()
    const { body: block } = await admin.postBlock({
      kind: "address",
      value: `jane@${createTestDomain()}`,
    })

    const refused = await requestApp(`/v1/blocks/${block.id}`, {
      method: "DELETE",
      token: admin.token,
    })
    const removed = await requestApp("/rpc/blocks/remove", {
      method: "POST",
      headers: { cookie: person.cookie, "x-csrf-token": "orpc" },
      body: { json: { id: block.id } },
    })

    expect(refused.status).toBe(403)
    expect(removed.status).toBe(200)
    expect(await db.block.count({ where: { id: block.id } })).toBe(0)
  })

  test("records the person who added a block", async () => {
    await using person = await signUpTestPerson()
    const value = `jane@${createTestDomain()}`

    const response = await requestApp("/rpc/blocks/create", {
      method: "POST",
      headers: { cookie: person.cookie, "x-csrf-token": "orpc" },
      body: { json: { kind: "address", value } },
    })

    try {
      expect(response.status).toBe(200)
      expect(await db.block.findFirst({ where: { value } })).toMatchObject({
        createdById: person.user.id,
      })
    } finally {
      await db.block.deleteMany({ where: { value } })
    }
  })
})
