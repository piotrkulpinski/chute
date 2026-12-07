import { db } from "@chute/database"
import { createTestWorkspace } from "@chute/database/test-workspace"
import { createTestKey, requestApp } from "./test-api"

/** A workspace and key set up for double opt-in, for the subscribe and confirm suites. */

interface SubscribeBody {
  result: string
  contact: { id: string; email: string; status: string } | null
  messageId: string | null
}

const PUBLIC_DOMAIN_SUFFIX = "news.example.com"

/**
 * A workspace with a sender, a public domain, an opt-in newsletter and a default-on report, and
 * a `contacts` key with a helper that posts to its subscribe path.
 */
export async function createSubscribeClient() {
  return await createTestWorkspace(async fixture => {
    const workspaceId = fixture.workspace.id
    const publicDomain = `${fixture.workspace.slug}.${PUBLIC_DOMAIN_SUFFIX}`
    await db.workspace.update({
      where: { id: workspaceId },
      data: {
        transactionalFrom: "Example News <news@example.com>",
        publicDomain,
        branding: { name: "Example News", accentColor: "#0f766e" },
      },
    })
    await db.topic.createMany({
      data: [
        { workspaceId, key: "newsletter", name: "Newsletter", kind: "marketing" },
        {
          workspaceId,
          key: "weekly-report",
          name: "Weekly report",
          kind: "notification",
          defaultSubscribed: true,
        },
      ],
    })
    const { token } = await createTestKey(workspaceId, ["contacts"])

    async function subscribe(body: object) {
      const response = await requestApp(
        `/v1/workspaces/${fixture.workspace.slug}/contacts/subscribe`,
        {
          method: "POST",
          token,
          body,
        },
      )
      return { status: response.status, body: (await response.json()) as SubscribeBody }
    }

    /** The token in the confirmation link of a stored message. */
    async function getConfirmToken(messageId: string) {
      const message = await db.message.findUniqueOrThrow({ where: { id: messageId } })
      const match = message.text?.match(/\/confirm\/([\w.-]+)/)
      if (!match?.[1]) throw new Error(`The message ${messageId} carries no confirmation link`)

      return match[1]
    }

    return { ...fixture, workspaceId, publicDomain, token, subscribe, getConfirmToken }
  })
}
