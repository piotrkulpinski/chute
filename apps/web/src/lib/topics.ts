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

export type Topic = AppOutputs["topics"]["list"]["data"][number]

export type Subscription = AppOutputs["subscriptions"]["list"]["data"][number]

export const TOPIC_KIND_LABELS = {
  marketing: "Marketing",
  notification: "Notification",
} as const satisfies Record<TopicKind, string>

const TOPIC_KIND_VALUES = getEnumValues(TOPIC_KIND_LABELS)

export function topicsQuery(workspace: string) {
  return orpc.topics.list.queryOptions({ input: { workspace }, select: ({ data }) => data })
}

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

export const newTopicSchema = z.object({
  name,
  key: z.string().refine(isTopicKey, TOPIC_KEY_RULE),
  kind: z.enum(TOPIC_KIND_VALUES),
  description,
  defaultSubscribed: z.boolean(),
})

export const editTopicSchema = z.object({ name, description })
