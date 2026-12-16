import { describe, expect, test } from "bun:test"
import { findWorkspaceIconVersion, WORKSPACE_ICON_MAX_BYTES } from "@chute/core/workspaces"
import { skipWithoutPostgres } from "@chute/database/test-postgres"
import { createTestWorkspace } from "@chute/database/test-workspace"
import { findWorkspace, updateWorkspace } from "@chute/database/workspaces"
import { fillWorkspaceFavicon } from "../jobs/fill-workspace-favicons"
import { requestApp, requestRpc, signUpTestPerson } from "../test-api"
import { serveWorkspaceIcon } from "./workspace-icon"

const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="

const PROVIDER = {
  name: "fake",
  async find() {
    return { body: Uint8Array.fromBase64(PNG), contentType: "image/png" }
  },
}

describe("workspace icons", () => {
  test.skipIf(skipWithoutPostgres)(
    "a signed-in person can upload, replace and remove an icon",
    async () => {
      await using fixture = await createTestWorkspace()
      await using person = await signUpTestPerson()
      const { id } = fixture.workspace
      const headers = { cookie: person.cookie }
      const path = `/api/workspaces/${id}/icon`
      const sender = "mail.example.com"
      const workspace = await updateWorkspace({ id, marketingFrom: `hello@${sender}` })
      await fillWorkspaceFavicon(workspace, PROVIDER)

      async function save(icon: string | null) {
        return await requestRpc("workspaces/update", person.cookie, { workspace: id, icon })
      }

      expect((await save(PNG)).status).toBe(200)
      const saved = await updateWorkspace({ id, name: "Renamed" })
      expect(saved).not.toHaveProperty("icon")
      expect(saved.iconHash).toBeString()
      const url = `${path}?v=${saved.iconHash}`
      const signedOut = await requestApp(url)
      expect(signedOut.status).toBe(404)
      expect(signedOut.headers.get("cache-control")).toBe("no-store")
      expect((await requestApp(url, { headers, token: "invalid" })).status).toBe(404)
      await using incomplete = await signUpTestPerson({ twoFactor: false })
      const passwordOnly = await requestApp(url, { headers: { cookie: incomplete.cookie } })
      expect(passwordOnly.status).toBe(404)

      const response = await requestApp(url, { headers })
      expect(response.headers.get("content-type")).toBe("image/png")
      expect(await response.bytes()).toEqual(Uint8Array.fromBase64(PNG))
      expect((await requestApp(`${path}?v=${sender}`, { headers })).status).toBe(404)

      const replacement = "UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA"
      expect((await save(replacement)).status).toBe(200)
      const stale = await requestApp(url, { headers })
      expect(stale.status).toBe(404)
      expect(stale.headers.get("cache-control")).toBe("no-store")
      const changed = await findWorkspace(id)
      const replaced = await requestApp(`${path}?v=${changed?.iconHash}`, { headers })
      expect(replaced.headers.get("content-type")).toBe("image/webp")
      expect((await save(null)).status).toBe(200)
      const cleared = await findWorkspace(id)
      expect(cleared && findWorkspaceIconVersion(cleared)).toBe(sender)
      const restored = await requestApp(`${path}?v=${sender}`, { headers })
      expect(await restored.bytes()).toEqual(Uint8Array.fromBase64(PNG))

      const changedSender = await requestRpc("workspaces/updateSenders", person.cookie, {
        workspace: id,
        transactionalFrom: "hello@local.example",
      })
      expect(changedSender.status).toBe(200)
      expect((await findWorkspace(id))?.faviconDomain).toBeNull()
      expect((await requestApp(`${path}?v=${sender}`, { headers })).status).toBe(404)
    },
  )

  test.skipIf(skipWithoutPostgres)("rejects unsupported images and oversized uploads", async () => {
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

  test.skipIf(skipWithoutPostgres)(
    "stores the sender’s favicon once and serves it from the database",
    async () => {
      await using fixture = await createTestWorkspace()
      const { id } = fixture.workspace
      expect(findWorkspaceIconVersion(fixture.workspace)).toBeUndefined()
      const workspace = await updateWorkspace({
        id,
        transactionalFrom: "Example <hello@Mail.Example.co.uk>",
        marketingFrom: "news@other.example.com",
      })
      expect(findWorkspaceIconVersion(workspace)).toBeUndefined()
      const hosts: string[] = []
      const provider = {
        name: "fake",
        async find(host: string) {
          hosts.push(host)
          if (host !== "example.co.uk") return null
          await updateWorkspace({ id, transactionalFrom: "Renamed <hello@mail.example.co.uk>" })
          return await PROVIDER.find()
        },
      }

      const stored = await fillWorkspaceFavicon(workspace, provider)
      expect(stored).not.toHaveProperty("favicon")
      const version = findWorkspaceIconVersion(stored)
      expect(version).toBe("mail.example.co.uk")
      await fillWorkspaceFavicon(stored, provider)
      expect((await serveWorkspaceIcon(id, "other.example.com")).status).toBe(404)
      const response = await serveWorkspaceIcon(id, version)
      expect(await response.bytes()).toEqual(Uint8Array.fromBase64(PNG))
      expect(hosts).toEqual(["mail.example.co.uk", "example.co.uk"])

      const changed = await updateWorkspace({ id, transactionalFrom: "hello@site.vercel.app" })
      expect((await serveWorkspaceIcon(id, version)).status).toBe(404)
      hosts.length = 0
      const missing = await fillWorkspaceFavicon(changed, provider)
      expect(findWorkspaceIconVersion(missing)).toBeUndefined()
      const local = await updateWorkspace({ id, transactionalFrom: "hello@local.example" })
      await fillWorkspaceFavicon(local, provider)
      expect(hosts).toEqual(["site.vercel.app"])
    },
  )

  test.skipIf(skipWithoutPostgres)(
    "a late download cannot overwrite a new sender’s favicon",
    async () => {
      await using fixture = await createTestWorkspace()
      const { id } = fixture.workspace
      const first = await updateWorkspace({ id, transactionalFrom: "hello@first.example.com" })
      await fillWorkspaceFavicon(first, {
        name: "delayed",
        async find() {
          const second = await updateWorkspace({
            id,
            transactionalFrom: "hello@second.example.com",
          })
          await fillWorkspaceFavicon(second, PROVIDER)
          return await PROVIDER.find()
        },
      })
      expect((await findWorkspace(id))?.faviconDomain).toBe("second.example.com")
    },
  )
})
