import { describe, expect, test } from "bun:test"
import { WORKSPACE_ICON_MAX_BYTES } from "@chute/core/workspaces"
import { skipWithoutPostgres } from "@chute/database/test-postgres"
import { createTestWorkspace } from "@chute/database/test-workspace"
import { findWorkspace, updateWorkspace, updateWorkspaceSenders } from "@chute/database/workspaces"
import { requestApp, requestRpc, signUpTestPerson } from "../test-api"
import { fetchWorkspaceFavicon } from "./workspace-icon"

const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
const WEBP = "UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA"

test("a sender subdomain falls back to its own site and skips reserved names", async () => {
  const hosts: string[] = []
  const provider = {
    name: "fake",
    async find(host: string) {
      hosts.push(host)
      if (host !== "example.co.uk") return null
      return { body: Uint8Array.fromBase64(PNG), contentType: "image/png" }
    },
  }

  expect(await fetchWorkspaceFavicon("mail.example.co.uk", provider)).toEqual(
    Uint8Array.fromBase64(PNG),
  )
  expect(await fetchWorkspaceFavicon("site.vercel.app", provider)).toBeNull()
  expect(await fetchWorkspaceFavicon("local.example", provider)).toBeNull()
  expect(hosts).toEqual(["mail.example.co.uk", "example.co.uk", "site.vercel.app"])
})

describe.skipIf(skipWithoutPostgres)("workspace icons", () => {
  test("the switcher knows which workspaces can show an image", async () => {
    await using empty = await createTestWorkspace()
    await using uploaded = await createTestWorkspace()
    await using automatic = await createTestWorkspace()
    await using person = await signUpTestPerson()

    await updateWorkspace({ id: uploaded.workspace.id, icon: Uint8Array.fromBase64(WEBP) })
    await updateWorkspaceSenders(automatic.workspace, {
      marketingFrom: "hello@example.com",
      favicon: Uint8Array.fromBase64(PNG),
    })

    const list = await requestRpc("workspaces/list", person.cookie, {})
    expect(await list.json()).toMatchObject({
      json: {
        data: expect.arrayContaining([
          expect.objectContaining({ id: empty.workspace.id, hasIcon: false }),
          expect.objectContaining({ id: uploaded.workspace.id, hasIcon: true }),
          expect.objectContaining({ id: automatic.workspace.id, hasIcon: true }),
        ]),
      },
    })
    const details = await requestRpc("workspaces/get", person.cookie, {
      workspace: empty.workspace.id,
    })
    expect(await details.json()).toMatchObject({ json: { hasIcon: false, hasCustomIcon: false } })
  })

  test("caches each version privately and restores the favicon after removal", async () => {
    await using fixture = await createTestWorkspace()
    await using person = await signUpTestPerson()
    const { id } = fixture.workspace
    const headers = { cookie: person.cookie }
    const path = `/api/workspaces/${id}/icon`
    const workspace = await updateWorkspaceSenders(fixture.workspace, {
      marketingFrom: "hello@news.example.com",
      favicon: Uint8Array.fromBase64(PNG),
    })
    expect(workspace).not.toHaveProperty("favicon")

    async function save(icon: string | null) {
      const response = await requestRpc("workspaces/update", person.cookie, { workspace: id, icon })
      expect(response.status).toBe(200)
      const saved = await findWorkspace(id)
      expect(saved).not.toHaveProperty("icon")
      return `${path}?v=${saved?.updatedAt.getTime()}`
    }

    const url = await save(PNG)
    const details = await requestRpc("workspaces/get", person.cookie, { workspace: id })
    expect(await details.json()).toMatchObject({ json: { hasIcon: true, hasCustomIcon: true } })
    const signedOut = await requestApp(url)
    expect(signedOut.status).toBe(404)
    expect(signedOut.headers.get("cache-control")).toBe("no-store")
    expect((await requestApp(url, { headers, token: "invalid" })).status).toBe(404)
    await using incomplete = await signUpTestPerson({ twoFactor: false })
    expect((await requestApp(url, { headers: { cookie: incomplete.cookie } })).status).toBe(404)

    const response = await requestApp(url, { headers })
    expect(response.headers.get("content-type")).toBe("image/png")
    expect(response.headers.get("cache-control")).toBe("private, max-age=31536000, immutable")
    expect(await response.bytes()).toEqual(Uint8Array.fromBase64(PNG))

    const replaced = await save(WEBP)
    const stale = await requestApp(url, { headers })
    expect(stale.status).toBe(404)
    expect(stale.headers.get("cache-control")).toBe("no-store")
    expect((await requestApp(replaced, { headers })).headers.get("content-type")).toBe("image/webp")
    const cleared = await save(null)
    expect(cleared).not.toBe(replaced)
    expect(await (await requestApp(cleared, { headers })).bytes()).toEqual(
      Uint8Array.fromBase64(PNG),
    )
    const after = await requestRpc("workspaces/get", person.cookie, { workspace: id })
    expect(await after.json()).toMatchObject({ json: { hasIcon: true, hasCustomIcon: false } })
  })

  test("keeps a favicon for the same domain and clears it when the new domain has none", async () => {
    await using fixture = await createTestWorkspace()
    await using person = await signUpTestPerson()
    const { id } = fixture.workspace
    await updateWorkspaceSenders(fixture.workspace, {
      transactionalFrom: "hello@example.com",
      favicon: Uint8Array.fromBase64(PNG),
    })

    async function changeSender(transactionalFrom: string) {
      const response = await requestRpc("workspaces/updateSenders", person.cookie, {
        workspace: id,
        transactionalFrom,
      })
      expect(response.status).toBe(200)
      const workspace = await findWorkspace(id)
      return await requestApp(`/api/workspaces/${id}/icon?v=${workspace?.updatedAt.getTime()}`, {
        headers: { cookie: person.cookie },
      })
    }

    expect((await changeSender("Other <other@EXAMPLE.com>")).status).toBe(200)
    expect((await changeSender("hello@local.example")).status).toBe(204)
    expect(
      await updateWorkspaceSenders(fixture.workspace, { favicon: Uint8Array.fromBase64(PNG) }),
    ).toBeUndefined()
  })

  test("rejects unsupported images and oversized uploads", async () => {
    await using fixture = await createTestWorkspace()
    await using person = await signUpTestPerson()
    const workspace = fixture.workspace.id
    const tooLarge = new Uint8Array(WORKSPACE_ICON_MAX_BYTES + 1)
    tooLarge.set(Uint8Array.fromBase64(PNG))
    for (const icon of [btoa("<svg/>"), tooLarge.toBase64()]) {
      const response = await requestRpc("workspaces/update", person.cookie, { workspace, icon })
      expect(response.status).toBe(400)
    }
  })
})
