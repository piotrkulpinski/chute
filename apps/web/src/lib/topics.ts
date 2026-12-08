import {
  TOPIC_KEY_MAX_LENGTH,
  TOPIC_KEY_RULE,
  type TopicKind,
  isTopicKey,
} from "@chute/core/topics"
import type { QueryClient } from "@tanstack/react-query"
import { slugify } from "@underpin/utils"
import { z } from "zod"
import { orpc } from "~/lib/api"
import type { AppOutputs } from "~/lib/api-contract"
import { getEnumValues } from "~/lib/enums"

/** One topic of the workspace. */
export type Topic = AppOutputs["topics"]["list"]["data"][number]

/** One topic with a contact's choice for it. */
export type Subscription = AppOutputs["subscriptions"]["list"]["data"][number]

/** Each kind as the topic form and list name it. */
export const TOPIC_KIND_LABELS = {
  marketing: "Marketing",
  notification: "Notification",
} as const satisfies Record<TopicKind, string>

const TOPIC_KIND_VALUES = getEnumValues(TOPIC_KIND_LABELS)

/** The workspace's topics. */
export function topicsQuery(workspace: string) {
  return orpc.topics.list.queryOptions({ input: { workspace }, select: ({ data }) => data })
}

/** A contact's choice for every topic. */
export function subscriptionsQuery(workspace: string, contact: string) {
  return orpc.subscriptions.list.queryOptions({
    input: { workspace, contact },
    select: ({ data }) => data,
  })
}

/** A topic change stales the topics and every contact's subscriptions, which list them. */
export async function invalidateTopics(queryClient: QueryClient) {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: orpc.topics.key() }),
    queryClient.invalidateQueries({ queryKey: orpc.subscriptions.key() }),
  ])
}

/** A topic key derived from its name: `Weekly report` becomes `weekly-report`. */
export function formatTopicKey(text: string) {
  return slugify(text)
    .replace(/^[^a-z]+/, "")
    .slice(0, TOPIC_KEY_MAX_LENGTH)
}

const name = z
  .string()
  .trim()
  .min(1, "Give the topic a name.")
  .max(100, "Use at most 100 characters.")

const description = z.string().trim().max(500, "Use at most 500 characters.")

/** The New topic form. The API checks the same rules. */
export const newTopicSchema = z.object({
  name,
  key: z.string().refine(isTopicKey, TOPIC_KEY_RULE),
  kind: z.enum(TOPIC_KIND_VALUES),
  description,
  defaultSubscribed: z.boolean(),
})

/** The Edit topic form: the name and the description. */
export const editTopicSchema = z.object({ name, description })
