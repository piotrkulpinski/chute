import { db, requireRow } from "@chute/database"
import { messages, topics, workspaces } from "@chute/database/schema"
import { createTestWorkspace } from "@chute/database/test-workspace"
import { eq } from "drizzle-orm"
import { createTestKey, requestJson } from "./test-api"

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
    await db
      .update(workspaces)
      .set({
        transactionalFrom: "Example News <news@example.com>",
        publicDomain,
        branding: { name: "Example News", accentColor: "#0f766e" },
      })
      .where(eq(workspaces.id, workspaceId))
    await db.insert(topics).values([
      { workspaceId, key: "newsletter", name: "Newsletter", kind: "marketing" },
      {
        workspaceId,
        key: "weekly-report",
        name: "Weekly report",
        kind: "notification",
        defaultSubscribed: true,
      },
    ])
    const { token } = await createTestKey(workspaceId, ["contacts"])

    async function subscribe(body: object) {
      return await requestJson<SubscribeBody>(
        `/v1/workspaces/${fixture.workspace.slug}/contacts/subscribe`,
        { method: "POST", token, body },
      )
    }

    /** The token in the confirmation link of a stored message. */
    async function getConfirmToken(messageId: string) {
      const message = requireRow(
        await db.select().from(messages).where(eq(messages.id, messageId)).limit(1),
      )
      const match = message.text?.match(/\/confirm\/([\w.-]+)/)
      if (!match?.[1]) throw new Error(`The message ${messageId} carries no confirmation link`)

      return match[1]
    }

    return { ...fixture, workspaceId, publicDomain, token, subscribe, getConfirmToken }
  })
}
