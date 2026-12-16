import { db } from "@chute/database"
import { messages, workspaces } from "@chute/database/schema"
import { getTestRow } from "@chute/database/test-rows"
import { createTestTopics } from "@chute/database/test-topics"
import { createTestWorkspace } from "@chute/database/test-workspace"
import { eq } from "drizzle-orm"
import { createTestKey, requestJson } from "./test-api"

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
    const { newsletter, weeklyReport: report } = await createTestTopics(workspaceId)
    const { token } = await createTestKey(workspaceId, ["contacts"])

    async function subscribe(body: object) {
      return await requestJson<SubscribeBody>(
        `/v1/workspaces/${fixture.workspace.slug}/contacts/subscribe`,
        { method: "POST", token, body },
      )
    }

    async function getConfirmToken(messageId: string) {
      const message = await getTestRow(messages, eq(messages.id, messageId))
      const match = message.text?.match(/\/confirm\/([\w.-]+)/)
      if (!match?.[1]) throw new Error(`The message ${messageId} carries no confirmation link`)

      return match[1]
    }

    return {
      ...fixture,
      workspaceId,
      publicDomain,
      newsletter,
      report,
      token,
      subscribe,
      getConfirmToken,
    }
  })
}
