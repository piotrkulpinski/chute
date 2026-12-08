import { createTopic } from "./topics"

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
  const weeklyReport = await createTopic({
    workspaceId,
    key: "weekly-report",
    name: "Weekly report",
    kind: "notification",
    defaultSubscribed: true,
  })

  return { newsletter, weeklyReport }
}
