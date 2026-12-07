import { findContact, upsertContact } from "@chute/database/contacts"
import {
  listContactSubscriptions,
  listDefaultSubscriptions,
  listTopics,
  setContactSubscriptions,
} from "@chute/database/topics"
import { ORPCError } from "@orpc/server"
import { z } from "zod"
import { findPreferencesUrl } from "../../lib/preferences"
import { authedProcedure, workspaceMiddleware } from "../procedures"
import { contactKeyInput, subscriptionOutput, subscriptionStatus } from "../schemas"

/**
 * A contact's subscriptions: its choice for each topic of the workspace. An app addresses the
 * contact by email, so an address without a contact reads each topic's default, and a write
 * creates the contact.
 */

const MAX_CHANGES = 100

const contactsProcedure = authedProcedure.meta({ scope: "contacts" })

const changeInput = z.object({
  topic: z.string().min(1).describe("The topic's key."),
  status: subscriptionStatus,
})

function getMissingContactError(contact: string) {
  return new ORPCError("NOT_FOUND", { message: `No contact "${contact}".` })
}

function isEmailAddress(contact: string) {
  return z.email().safeParse(contact).success
}

/** The contact the input names, or a 404. */
async function getContact(workspaceId: string, contact: string) {
  const found = await findContact({ workspaceId, contact })
  if (!found) throw getMissingContactError(contact)

  return found
}

/**
 * The contact the input names, created when the input is an address the workspace has no
 * contact for. An unknown id is a 404. A new contact at a suppressed address starts in the
 * status its suppression gives, as every contact write does.
 */
async function getOrCreateContact(workspaceId: string, contact: string) {
  const found = await findContact({ workspaceId, contact })
  if (found) return found
  if (!isEmailAddress(contact)) throw getMissingContactError(contact)

  const result = await upsertContact(workspaceId, { email: contact, source: "api" })
  if ("issues" in result) throw new Error("An upsert without properties is never refused")

  return result.contact
}

export const subscriptionsRouter = {
  list: contactsProcedure
    .meta({ readOnly: true })
    .route({
      method: "GET",
      path: "/workspaces/{workspace}/contacts/{contact}/subscriptions",
      operationId: "listSubscriptions",
      summary: "List a contact's subscriptions",
      description: [
        "Every topic of the workspace with the contact's choice for it and whether a send with",
        "the topic reaches the contact. An address without a contact answers each topic's",
        "default and creates nothing. Needs the `contacts` scope.",
      ].join(" "),
    })
    .input(contactKeyInput)
    .use(workspaceMiddleware)
    .output(z.object({ data: z.array(subscriptionOutput) }))
    .handler(async ({ input, context }) => {
      const workspaceId = context.workspace.id
      const contact = await findContact({ workspaceId, contact: input.contact })
      if (contact) return { data: await listContactSubscriptions(workspaceId, contact) }
      if (!isEmailAddress(input.contact)) throw getMissingContactError(input.contact)

      return { data: await listDefaultSubscriptions(workspaceId, input.contact) }
    }),

  update: contactsProcedure
    .meta({ idempotent: true })
    .route({
      method: "PATCH",
      path: "/workspaces/{workspace}/contacts/{contact}/subscriptions",
      operationId: "updateSubscriptions",
      summary: "Change a contact's subscriptions",
      description: [
        "Subscribes or unsubscribes the contact, topic by topic. A topic left out keeps its state.",
        "An address without a contact gets one, created `active` unless the address is suppressed.",
        "A contact that reported an email as spam or unsubscribed from everything cannot be",
        "subscribed again here: answers 409.",
        "Answers every topic as `listSubscriptions` does. Needs the `contacts` scope.",
      ].join(" "),
    })
    .input(
      contactKeyInput.extend({
        subscriptions: z
          .array(changeInput)
          .min(1)
          .max(MAX_CHANGES)
          .refine(
            changes => new Set(changes.map(change => change.topic)).size === changes.length,
            "Name each topic once.",
          ),
      }),
    )
    .use(workspaceMiddleware)
    .output(z.object({ data: z.array(subscriptionOutput) }))
    .handler(async ({ input, context }) => {
      const workspaceId = context.workspace.id
      const topics = new Map((await listTopics(workspaceId)).map(topic => [topic.key, topic]))
      const unknown = input.subscriptions.filter(change => !topics.has(change.topic))
      if (unknown.length > 0) {
        const keys = unknown.map(change => `"${change.topic}"`).join(", ")
        throw new ORPCError("BAD_REQUEST", { message: `The workspace has no topic ${keys}.` })
      }

      const contact = await getOrCreateContact(workspaceId, input.contact)

      const result = await setContactSubscriptions({
        workspaceId,
        contactId: contact.id,
        changes: input.subscriptions.flatMap(change => {
          const topic = topics.get(change.topic)
          return topic ? [{ topicId: topic.id, status: change.status }] : []
        }),
        source: context.caller.kind === "person" ? "person" : "api",
      })
      if (!result) throw getMissingContactError(input.contact)
      if (result.status === "blocked") {
        throw new ORPCError("CONFLICT", {
          message: `The contact is ${result.contactStatus}, so only the contact can subscribe again.`,
        })
      }

      // Read again, as the status may have changed since the contact was first read.
      const current = await getContact(workspaceId, contact.id)
      return { data: await listContactSubscriptions(workspaceId, current) }
    }),

  preferencesUrl: contactsProcedure
    .meta({ idempotent: true })
    .route({
      method: "POST",
      path: "/workspaces/{workspace}/contacts/{contact}/preferences-url",
      operationId: "createPreferencesUrl",
      summary: "Get the link to a contact's preferences page",
      description: [
        "The signed link to the page on the workspace's public domain where the contact manages",
        "every topic, the page an unsubscribe link in its emails opens. The link never expires.",
        "An address without a contact gets one, as in `updateSubscriptions`. Answers 400 when",
        "the workspace has no public domain. Needs the `contacts` scope.",
      ].join(" "),
    })
    .input(contactKeyInput)
    .use(workspaceMiddleware)
    .output(z.object({ url: z.url() }))
    .handler(async ({ input, context }) => {
      const { id, publicDomain } = context.workspace
      if (publicDomain === null) {
        throw new ORPCError("BAD_REQUEST", {
          message: "The workspace has no public domain, which serves the preferences page.",
        })
      }

      const contact = await getOrCreateContact(id, input.contact)
      const url = await findPreferencesUrl({ id, publicDomain }, contact.id)
      if (url === undefined) throw new ORPCError("NOT_FOUND", { message: "The workspace is gone." })

      return { url }
    }),
}
