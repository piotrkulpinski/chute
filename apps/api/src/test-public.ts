import { db, requireRow } from "@chute/database"
import { contacts, subscriptions, topics } from "@chute/database/schema"
import { findWorkspaceTokenSecret } from "@chute/database/workspaces"
import { and, eq } from "drizzle-orm"
import { app } from "./app"
import { createPreferencesToken, createUnsubscribeToken } from "./lib/link-tokens"
import { createSubscribeClient } from "./test-subscribe"

/** A workspace with a public domain, two topics and an active contact, for the public suites. */

interface PublicRequestOptions {
  method?: string
  /** Sent as `application/x-www-form-urlencoded`, a repeated name once per value. */
  form?: [string, string][]
  headers?: Record<string, string>
  /** Defaults to the workspace's public domain. */
  host?: string
}

const EMAIL = "reader@example.com"

/**
 * The subscribe suite's workspace (an opt-in `newsletter` and a default-on `weekly-report`), an
 * active contact subscribed to the newsletter, and helpers that sign its links and request its
 * public domain.
 */
export async function createPublicClient() {
  const client = await createSubscribeClient()
  const { workspaceId, publicDomain } = client

  const [newsletter, report] = await Promise.all([
    db
      .select()
      .from(topics)
      .where(and(eq(topics.workspaceId, workspaceId), eq(topics.key, "newsletter")))
      .limit(1)
      .then(requireRow),
    db
      .select()
      .from(topics)
      .where(and(eq(topics.workspaceId, workspaceId), eq(topics.key, "weekly-report")))
      .limit(1)
      .then(requireRow),
  ])
  const contact = requireRow(
    await db.insert(contacts).values({ workspaceId, email: EMAIL }).returning(),
  )
  await db.insert(subscriptions).values({
    workspaceId,
    contactId: contact.id,
    topicId: newsletter.id,
    status: "subscribed",
    source: "api",
  })

  const storedSecret = await findWorkspaceTokenSecret(workspaceId)
  if (storedSecret === undefined) throw new Error("The test workspace has no token secret")
  const secret: string = storedSecret

  function signUnsubscribe(topicId = newsletter.id, contactId = contact.id) {
    return createUnsubscribeToken(secret, { contactId, topicId })
  }

  function signPreferences(contactId = contact.id) {
    return createPreferencesToken(secret, { contactId })
  }

  /** One request to the app as a browser on the public domain sends it. */
  async function requestPublic(
    path: string,
    { method = "GET", form, headers = {}, host = publicDomain }: PublicRequestOptions = {},
  ) {
    return await app.request(`https://${host}${path}`, {
      method,
      headers: {
        ...(form && { "content-type": "application/x-www-form-urlencoded" }),
        ...headers,
      },
      body: form && new URLSearchParams(form).toString(),
    })
  }

  /** The contact's row for a topic, or null. */
  async function findSubscription(topicId: string) {
    const [subscription] = await db
      .select()
      .from(subscriptions)
      .where(and(eq(subscriptions.contactId, contact.id), eq(subscriptions.topicId, topicId)))
      .limit(1)
    return subscription ?? null
  }

  return {
    ...client,
    contact,
    newsletter,
    report,
    signUnsubscribe,
    signPreferences,
    requestPublic,
    findSubscription,
  }
}
