import { hasOptedOut, isSubscribed } from "@chute/core/topics"
import { getNewContactStatus } from "./contacts"
import type { Prisma } from "./generated/client/client"
import type { SubscriptionSource, SubscriptionStatus, TopicKind } from "./generated/client/enums"
import { db, type Transaction, type WorkspaceRecordKey } from "./index"

/** The queries for a workspace's topics and its contacts' subscriptions to them. */

interface CreateTopicOptions {
  workspaceId: string
  key: string
  name: string
  description?: string
  kind: TopicKind
  defaultSubscribed: boolean
}

interface UpdateTopicOptions extends WorkspaceRecordKey {
  name?: string
  /** Null clears it. */
  description?: string | null
}

/** One change to a contact's subscriptions. */
interface SubscriptionChange {
  topicId: string
  status: SubscriptionStatus
}

interface SetSubscriptionsOptions {
  workspaceId: string
  contactId: string
  changes: SubscriptionChange[]
  source: SubscriptionSource
}

/** The contact whose subscriptions are listed. Its status can block every topic. */
interface SubscriptionContact {
  id: string
  status: string
}

const TOPIC_SELECT = {
  id: true,
  key: true,
  name: true,
  description: true,
  kind: true,
  defaultSubscribed: true,
  createdAt: true,
  updatedAt: true,
  workspaceId: true,
} as const

/** Oldest first, so the order a person added the topics in holds. */
const TOPIC_ORDER = [
  { createdAt: "asc" },
  { key: "asc" },
] satisfies Prisma.TopicOrderByWithRelationInput[]

/** The same change to each of these topics. */
export function getSubscriptionChanges(
  topics: readonly { id: string }[],
  status: SubscriptionStatus,
): SubscriptionChange[] {
  return topics.map(topic => ({ topicId: topic.id, status }))
}

/** The workspace's topics, oldest first, so the order a person added them in holds. */
export async function listTopics(workspaceId: string) {
  return await db.topic.findMany({
    where: { workspaceId, deletedAt: null },
    select: TOPIC_SELECT,
    orderBy: TOPIC_ORDER,
  })
}

/** A topic of the workspace by its key. Undefined when there is none or it was deleted. */
export async function findTopicByKey(workspaceId: string, key: string) {
  const topic = await db.topic.findFirst({
    where: { workspaceId, key, deletedAt: null },
    select: TOPIC_SELECT,
  })
  return topic ?? undefined
}

/**
 * Whether the workspace has or had the topic with this id. A deleted topic counts, so a link in
 * an email sent before the deletion still records the opt-out.
 */
export async function hasTopic(workspaceId: string, id: string) {
  const topic = await db.topic.findFirst({ where: { id, workspaceId }, select: { id: true } })
  return topic !== null
}

/** The workspace's topics with these keys. A key without a topic, or a deleted one, is left out. */
export async function getTopicsByKeys(workspaceId: string, keys: readonly string[]) {
  return await db.topic.findMany({
    where: { workspaceId, key: { in: [...keys] }, deletedAt: null },
    select: TOPIC_SELECT,
  })
}

/**
 * Adds a topic. Its key, kind and default stay fixed after: sends name the key, and changing the
 * default would subscribe or unsubscribe every contact without a row at once. Throws a unique
 * violation when the workspace has or had a topic with the key: a deleted topic keeps it.
 */
export async function createTopic(data: CreateTopicOptions) {
  return await db.topic.create({ data, select: TOPIC_SELECT })
}

/** Renames a topic or changes its description. Undefined when the topic is gone. */
export async function updateTopic({ workspaceId, id, name, description }: UpdateTopicOptions) {
  const { count } = await db.topic.updateMany({
    where: { id, workspaceId, deletedAt: null },
    data: { name, description },
  })
  if (count === 0) return

  return await db.topic.findUniqueOrThrow({ where: { id }, select: TOPIC_SELECT })
}

/**
 * Deletes a topic by marking it: every read hides it and a send naming it is refused, while the
 * row keeps its key and its subscriptions. A topic created later can then never take the key and
 * count the contacts who unsubscribed as subscribed again. Undefined when the topic is gone.
 */
export async function deleteTopic({ workspaceId, id }: WorkspaceRecordKey) {
  const { count } = await db.topic.updateMany({
    where: { id, workspaceId, deletedAt: null },
    data: { deletedAt: new Date() },
  })
  if (count === 0) return

  return await db.topic.findUniqueOrThrow({ where: { id }, select: TOPIC_SELECT })
}

/**
 * Every topic of the workspace with the contact's choice for it: its row when it has one, and
 * whether it counts as subscribed (`isSubscribed` in `@chute/core/topics`).
 */
export async function listContactSubscriptions(workspaceId: string, contact: SubscriptionContact) {
  const topics = await db.topic.findMany({
    where: { workspaceId, deletedAt: null },
    select: {
      ...TOPIC_SELECT,
      subscriptions: {
        where: { contactId: contact.id },
        select: { status: true, source: true, changedAt: true },
      },
    },
    orderBy: TOPIC_ORDER,
  })

  return topics.map(({ subscriptions, ...topic }) => {
    const row = subscriptions[0]

    return {
      topic,
      status: row?.status ?? null,
      source: row?.source ?? null,
      changedAt: row?.changedAt ?? null,
      isSubscribed: isSubscribed({
        defaultSubscribed: topic.defaultSubscribed,
        status: row?.status,
        contactStatus: contact.status,
      }),
    }
  })
}

/**
 * Every topic of the workspace as `listContactSubscriptions` answers it for an address without
 * a contact. It has no choice, so each topic's default decides, unless a suppression would start
 * a contact at the address `complained`: then no topic counts it, as after a write creates it.
 */
export async function listDefaultSubscriptions(workspaceId: string, email: string) {
  const [topics, contactStatus] = await Promise.all([
    listTopics(workspaceId),
    getNewContactStatus(workspaceId, email),
  ])

  return topics.map(topic => ({
    topic,
    status: null,
    source: null,
    changedAt: null,
    isSubscribed: isSubscribed({ defaultSubscribed: topic.defaultSubscribed, contactStatus }),
  }))
}

/**
 * Writes the status of each subscription inside the caller's transaction. A row whose status
 * already matches keeps its source and its `changedAt`, so a repeated call changes nothing.
 */
export async function writeSubscriptions(
  transaction: Transaction,
  { workspaceId, contactId, changes, source }: SetSubscriptionsOptions,
) {
  const now = new Date()

  for (const status of ["subscribed", "unsubscribed"] as const) {
    const topicIds = changes
      .filter(change => change.status === status)
      .map(change => change.topicId)
    if (topicIds.length === 0) continue

    await transaction.subscription.updateMany({
      where: { contactId, topicId: { in: topicIds }, status: { not: status } },
      data: { status, source, changedAt: now },
    })
    await transaction.subscription.createMany({
      data: topicIds.map(topicId => ({
        workspaceId,
        contactId,
        topicId,
        status,
        source,
        changedAt: now,
      })),
      skipDuplicates: true,
    })
  }
}

/**
 * Locks the workspace's contact for the rest of the caller's transaction, and answers its status,
 * or undefined when the contact is gone.
 */
async function lockContactStatus(transaction: Transaction, workspaceId: string, contactId: string) {
  const [contact] = await transaction.$queryRaw<{ status: string }[]>`
    SELECT "status"::text AS status FROM "Contact"
    WHERE "id" = ${contactId} AND "workspaceId" = ${workspaceId} FOR UPDATE`
  return contact?.status
}

/**
 * Sets a contact's subscriptions to the topics named, in one transaction that holds the contact's
 * row. A contact that complained or unsubscribed from everything cannot be subscribed here, since
 * only the contact can take that back: the answer is then its status, and nothing changes. The
 * status is read under the lock, so a complaint stored at the same moment is never overwritten.
 * Undefined when the contact is gone.
 */
export async function setContactSubscriptions(
  options: SetSubscriptionsOptions,
): Promise<{ status: "updated" } | { status: "blocked"; contactStatus: string } | undefined> {
  const { workspaceId, contactId, changes } = options

  return await db.$transaction(async transaction => {
    const contactStatus = await lockContactStatus(transaction, workspaceId, contactId)
    if (contactStatus === undefined) return

    const subscribes = changes.some(change => change.status === "subscribed")
    if (subscribes && hasOptedOut(contactStatus)) {
      return { status: "blocked" as const, contactStatus }
    }

    await writeSubscriptions(transaction, options)
    return { status: "updated" as const }
  })
}

/**
 * Unsubscribes the workspace's contacts at these addresses from every topic, writing a row for
 * each topic, so a default-on topic stops counting them too. Runs inside the caller's
 * transaction, as the complaint that causes it is stored there.
 */
export async function unsubscribeFromEveryTopic(
  transaction: Transaction,
  workspaceId: string,
  emails: string[],
) {
  const topics = await transaction.topic.findMany({ where: { workspaceId }, select: { id: true } })
  if (topics.length === 0) return

  const contacts = await transaction.contact.findMany({
    where: { workspaceId, email: { in: emails } },
    select: { id: true },
  })

  const changes = getSubscriptionChanges(topics, "unsubscribed")
  for (const contact of contacts) {
    await writeSubscriptions(transaction, {
      workspaceId,
      contactId: contact.id,
      changes,
      source: "complaint",
    })
  }
}

/**
 * Opts a contact out of every topic, as its own choice: writes an opt-out row for each topic of
 * the workspace, deleted ones included, and sets an `active` or `pending` contact to
 * `unsubscribed`, so a topic created later never counts it either. Only double opt-in lifts it.
 * A `bounced` or `complained` contact keeps its status, which blocks it already. Runs under the
 * contact's row lock. False when the contact is gone.
 */
export async function unsubscribeFromEverything(
  workspaceId: string,
  contactId: string,
  source: SubscriptionSource,
) {
  return await db.$transaction(async transaction => {
    const contactStatus = await lockContactStatus(transaction, workspaceId, contactId)
    if (contactStatus === undefined) return false

    if (contactStatus === "active" || contactStatus === "pending") {
      await transaction.contact.update({
        where: { id: contactId },
        data: { status: "unsubscribed" },
      })
    }

    const topics = await transaction.topic.findMany({
      where: { workspaceId },
      select: { id: true },
    })
    await writeSubscriptions(transaction, {
      workspaceId,
      contactId,
      changes: getSubscriptionChanges(topics, "unsubscribed"),
      source,
    })
    return true
  })
}
