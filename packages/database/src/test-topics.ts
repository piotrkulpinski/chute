import { eq } from "drizzle-orm"
import { db, requireRow } from "./index"
import { subscriptions } from "./schema"
import { createTopic } from "./topics"

export async function createWeeklyReportTopic(workspaceId: string, defaultSubscribed = true) {
  return await createTopic({
    workspaceId,
    key: "weekly-report",
    name: "Weekly report",
    kind: "notification",
    defaultSubscribed,
  })
}

/**
 * The two kinds of topic a test of subscriptions needs, in a test workspace: an opt-in marketing
 * newsletter and a default-on notification topic.
 */
export async function createTestTopics(workspaceId: string) {
  const newsletter = await createTopic({
    workspaceId,
    key: "newsletter",
    name: "Newsletter",
    kind: "marketing",
    defaultSubscribed: false,
  })
  const weeklyReport = await createWeeklyReportTopic(workspaceId)

  return { newsletter, weeklyReport }
}

export async function getOnlySubscription(contactId: string) {
  const rows = await db.select().from(subscriptions).where(eq(subscriptions.contactId, contactId))
  if (rows.length !== 1) throw new Error(`Expected one subscription, found ${rows.length}`)
  return requireRow(rows)
}
