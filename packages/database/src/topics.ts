import { hasOptedOut, isSubscribed } from "@chute/core/topics"
import { chunk, uniq } from "@underpin/utils"
import { and, eq, inArray, isNull, ne } from "drizzle-orm"
import { getNewContactStatus } from "./contacts"
import {
  SUBSCRIPTION_STATUSES,
  type SubscriptionSource,
  type SubscriptionStatus,
  type TopicKind,
} from "./enums"
import { db, requireRow, type Transaction, type WorkspaceRecordKey } from "./index"
import { topics, subscriptions, contacts } from "./schema"
import { matchesAnyText } from "./search"

export type SubscriptionTopic = Pick<typeof topics.$inferSelect, "id" | "key" | "defaultSubscribed">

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

interface SubscriptionChange {
  topicId: string
  status: SubscriptionStatus
}

interface SubscriptionBatch {
  workspaceId: string
  contactIds: string[]
  topicIds: string[]
  status: SubscriptionStatus
  source: SubscriptionSource
  changedAt: Date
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
  id: topics.id,
  key: topics.key,
  name: topics.name,
  description: topics.description,
  kind: topics.kind,
  defaultSubscribed: topics.defaultSubscribed,
  createdAt: topics.createdAt,
  updatedAt: topics.updatedAt,
  workspaceId: topics.workspaceId,
}

function buildVisibleTopics(workspaceId: string) {
  return and(eq(topics.workspaceId, workspaceId), isNull(topics.deletedAt))
}

export function getSubscriptionChanges(
  topics: readonly { id: string }[],
  status: SubscriptionStatus,
): SubscriptionChange[] {
  return topics.map(topic => ({ topicId: topic.id, status }))
}

/** The workspace's topics, oldest first, so the order a person added them in holds. */
export async function listTopics(workspaceId: string) {
  return await db
    .select(TOPIC_SELECT)
    .from(topics)
    .where(buildVisibleTopics(workspaceId))
    .orderBy(topics.createdAt, topics.key)
}

/** A topic of the workspace by its key. Undefined when there is none or it was deleted. */
export async function findTopicByKey(workspaceId: string, key: string) {
  const [topic] = await db
    .select(TOPIC_SELECT)
    .from(topics)
    .where(and(buildVisibleTopics(workspaceId), eq(topics.key, key)))
  return topic
}

/**
 * Whether the workspace has or had the topic with this id. A deleted topic counts, so a link in
 * an email sent before the deletion still records the opt-out.
 */
export async function hasTopic(workspaceId: string, id: string) {
  const [topic] = await db
    .select({ id: topics.id })
    .from(topics)
    .where(and(eq(topics.workspaceId, workspaceId), eq(topics.id, id)))
  return topic !== undefined
}

/** The workspace's topics with these keys. A key without a topic, or a deleted one, is left out. */
export async function getTopicsByKeys(workspaceId: string, keys: readonly string[]) {
  return await db
    .select(TOPIC_SELECT)
    .from(topics)
    .where(and(buildVisibleTopics(workspaceId), inArray(topics.key, keys)))
}

/**
 * Adds a topic. Its key, kind and default stay fixed after: sends name the key, and changing the
 * default would subscribe or unsubscribe every contact without a row at once. Throws a unique
 * violation when the workspace has or had a topic with the key: a deleted topic keeps it.
 */
export async function createTopic(data: CreateTopicOptions) {
  return requireRow(await db.insert(topics).values(data).returning(TOPIC_SELECT))
}

/** Renames a topic or changes its description. Undefined when the topic is gone. */
export async function updateTopic({ workspaceId, id, name, description }: UpdateTopicOptions) {
  const where = and(buildVisibleTopics(workspaceId), eq(topics.id, id))
  const [topic] =
    name === undefined && description === undefined
      ? await db.select(TOPIC_SELECT).from(topics).where(where)
      : await db.update(topics).set({ name, description }).where(where).returning(TOPIC_SELECT)
  return topic
}

/**
 * Deletes a topic by marking it: every read hides it and a send naming it is refused, while the
 * row keeps its key and its subscriptions. A topic created later can then never take the key and
 * count the contacts who unsubscribed as subscribed again. Undefined when the topic is gone.
 */
export async function deleteTopic({ workspaceId, id }: WorkspaceRecordKey) {
  const [topic] = await db
    .update(topics)
    .set({ deletedAt: new Date() })
    .where(and(buildVisibleTopics(workspaceId), eq(topics.id, id)))
    .returning(TOPIC_SELECT)
  return topic
}

/**
 * Every topic of the workspace with the contact's choice for it: its row when it has one, and
 * whether it counts as subscribed (`isSubscribed` in `@chute/core/topics`).
 */
export async function listContactSubscriptions(workspaceId: string, contact: SubscriptionContact) {
  const rows = await db
    .select({
      topic: TOPIC_SELECT,
      subscription: {
        status: subscriptions.status,
        source: subscriptions.source,
        changedAt: subscriptions.changedAt,
      },
    })
    .from(topics)
    .leftJoin(
      subscriptions,
      and(eq(subscriptions.topicId, topics.id), eq(subscriptions.contactId, contact.id)),
    )
    .where(buildVisibleTopics(workspaceId))
    .orderBy(topics.createdAt, topics.key)

  return rows.map(({ subscription: row, topic }) => ({
    topic,
    status: row?.status ?? null,
    source: row?.source ?? null,
    changedAt: row?.changedAt ?? null,
    isSubscribed: isSubscribed({
      defaultSubscribed: topic.defaultSubscribed,
      status: row?.status,
      contactStatus: contact.status,
    }),
  }))
}

/**
 * Every topic of the workspace as `listContactSubscriptions` answers it for an address without
 * a contact. It has no choice, so each topic's default decides, unless a suppression would start
 * a contact at the address `complained`: then no topic counts it, as after a write creates it.
 */
export async function listDefaultSubscriptions(workspaceId: string, email: string) {
  const [rows, contactStatus] = await Promise.all([
    listTopics(workspaceId),
    getNewContactStatus(workspaceId, email),
  ])

  return rows.map(topic => ({
    topic,
    status: null,
    source: null,
    changedAt: null,
    isSubscribed: isSubscribed({ defaultSubscribed: topic.defaultSubscribed, contactStatus }),
  }))
}

async function writeSubscriptionBatch(
  transaction: Transaction,
  { workspaceId, contactIds, topicIds, status, source, changedAt }: SubscriptionBatch,
) {
  const rows = contactIds.flatMap(contactId =>
    topicIds.map(topicId => ({ workspaceId, contactId, topicId, status, source, changedAt })),
  )

  // Each recipient needs a row per topic. Bound the number of parameters in one statement.
  for (const batch of chunk(rows, 1000)) {
    await transaction
      .insert(subscriptions)
      .values(batch)
      .onConflictDoUpdate({
        target: [subscriptions.contactId, subscriptions.topicId],
        set: { status, source, changedAt },
        setWhere: and(eq(subscriptions.workspaceId, workspaceId), ne(subscriptions.status, status)),
      })
  }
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

  for (const status of SUBSCRIPTION_STATUSES) {
    const topicIds = changes
      .filter(change => change.status === status)
      .map(change => change.topicId)
    if (topicIds.length === 0) continue

    await writeSubscriptionBatch(transaction, {
      workspaceId,
      contactIds: [contactId],
      topicIds: uniq(topicIds),
      status,
      source,
      changedAt: now,
    })
  }
}

/**
 * Locks the workspace's contact for the rest of the caller's transaction, and answers its status,
 * or undefined when the contact is gone.
 */
async function lockContactStatus(transaction: Transaction, workspaceId: string, contactId: string) {
  const [contact] = await transaction
    .select({ status: contacts.status })
    .from(contacts)
    .where(and(eq(contacts.id, contactId), eq(contacts.workspaceId, workspaceId)))
    .for("update")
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

  return await db.transaction(async transaction => {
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

// Opt-outs include deleted topics so restoring a topic cannot resubscribe a contact.
async function listAllTopicIds(transaction: Transaction, workspaceId: string) {
  const topicRows = await transaction
    .select({ id: topics.id })
    .from(topics)
    .where(eq(topics.workspaceId, workspaceId))
  return topicRows.map(topic => topic.id)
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
  const topicIds = await listAllTopicIds(transaction, workspaceId)
  if (topicIds.length === 0) return

  const contactRows = await transaction
    .select({ id: contacts.id })
    .from(contacts)
    .where(and(eq(contacts.workspaceId, workspaceId), matchesAnyText(contacts.email, emails)))

  await writeSubscriptionBatch(transaction, {
    workspaceId,
    contactIds: contactRows.map(contact => contact.id),
    topicIds,
    status: "unsubscribed",
    source: "complaint",
    changedAt: new Date(),
  })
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
  return await db.transaction(async transaction => {
    const contactStatus = await lockContactStatus(transaction, workspaceId, contactId)
    if (contactStatus === undefined) return false

    if (contactStatus === "active" || contactStatus === "pending") {
      await transaction
        .update(contacts)
        .set({ status: "unsubscribed" })
        .where(eq(contacts.id, contactId))
    }

    await writeSubscriptionBatch(transaction, {
      workspaceId,
      contactIds: [contactId],
      topicIds: await listAllTopicIds(transaction, workspaceId),
      status: "unsubscribed",
      source,
      changedAt: new Date(),
    })
    return true
  })
}
