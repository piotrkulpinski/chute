import { isTopicKey, TOPIC_KEY_MAX_LENGTH, TOPIC_KEY_RULE } from "@chute/core/topics"
import { isUniqueViolation } from "@chute/database/errors"
import { createTopic, deleteTopic, listTopics, updateTopic } from "@chute/database/topics"
import { ORPCError } from "@orpc/server"
import { z } from "zod"
import {
  adminProcedure,
  authedProcedure,
  personProcedure,
  workspaceMiddleware,
} from "../procedures"
import { topicKind, topicOutput, workspaceInput } from "../schemas"

/** A workspace's topics: the categories a contact subscribes to and a send names. */

const name = z.string().trim().min(1).max(100)

const description = z.string().trim().min(1).max(500)

const topicIdInput = workspaceInput.extend({
  id: z.string().min(1).describe("The topic's id."),
})

function getMissingTopicError(id: string) {
  return new ORPCError("NOT_FOUND", { message: `No topic "${id}".` })
}

export const topicsRouter = {
  list: authedProcedure
    .meta({ scope: "contacts", readOnly: true })
    .route({
      method: "GET",
      path: "/workspaces/{workspace}/topics",
      operationId: "listTopics",
      summary: "List a workspace's topics",
      description: "Oldest first. Needs the `contacts` scope.",
    })
    .input(workspaceInput)
    .use(workspaceMiddleware)
    .output(z.object({ data: z.array(topicOutput) }))
    .handler(async ({ context }) => ({ data: await listTopics(context.workspace.id) })),

  create: adminProcedure
    .route({
      method: "POST",
      path: "/workspaces/{workspace}/topics",
      successStatus: 201,
      operationId: "createTopic",
      summary: "Add a topic",
      description: [
        "The key, the kind and the default are fixed once created.",
        "A marketing topic is always opt-in. Needs the `admin` scope.",
      ].join(" "),
    })
    .input(
      workspaceInput.extend({
        key: z
          .string()
          .max(TOPIC_KEY_MAX_LENGTH)
          .refine(isTopicKey, TOPIC_KEY_RULE)
          .describe("How a send names the topic, such as `weekly-report`."),
        name,
        description: description.optional(),
        kind: topicKind.describe(
          "`marketing` for newsletters and announcements, `notification` for what an app sends a user.",
        ),
        defaultSubscribed: z
          .boolean()
          .default(false)
          .describe(
            "Whether a contact without a choice counts as subscribed. Only a notification topic may be.",
          ),
      }),
    )
    .use(workspaceMiddleware)
    .output(topicOutput)
    .handler(async ({ input, context }) => {
      // Marketing email needs the reader's consent first, so nobody is subscribed by default.
      if (input.kind === "marketing" && input.defaultSubscribed) {
        throw new ORPCError("BAD_REQUEST", {
          message: "A marketing topic is opt-in: create it with `defaultSubscribed` false.",
        })
      }

      try {
        return await createTopic({
          workspaceId: context.workspace.id,
          key: input.key,
          name: input.name,
          description: input.description,
          kind: input.kind,
          defaultSubscribed: input.defaultSubscribed,
        })
      } catch (error) {
        if (!isUniqueViolation(error)) throw error
        throw new ORPCError("CONFLICT", {
          message: `The key "${input.key}" belongs to a topic of the workspace, or to one it deleted. Pick another key.`,
        })
      }
    }),

  update: adminProcedure
    .route({
      method: "PATCH",
      path: "/workspaces/{workspace}/topics/{id}",
      operationId: "updateTopic",
      summary: "Change a topic",
      description: "Changes the name or the description. Needs the `admin` scope.",
    })
    .input(
      topicIdInput.extend({
        name: name.optional(),
        description: description.nullable().optional().describe("Null clears it."),
      }),
    )
    .use(workspaceMiddleware)
    .output(topicOutput)
    .handler(async ({ input, context }) => {
      const topic = await updateTopic({
        workspaceId: context.workspace.id,
        id: input.id,
        name: input.name,
        description: input.description,
      })
      if (!topic) throw getMissingTopicError(input.id)

      return topic
    }),

  // Person-only, so off every API key and the MCP server: it stops every send naming the topic,
  // which a person decides in the web app, never an app or an agent as a side step.
  delete: personProcedure
    .route({
      method: "DELETE",
      path: "/workspaces/{workspace}/topics/{id}",
      operationId: "deleteTopic",
      summary: "Delete a topic",
      description: [
        "Hides the topic, and a send that names it afterwards answers 400. This cannot be undone.",
        "Every contact's choice is kept and the key stays taken, so no new topic can reuse it.",
        "Only a signed-in person may do this.",
      ].join(" "),
    })
    .input(topicIdInput)
    .use(workspaceMiddleware)
    .output(topicOutput)
    .handler(async ({ input, context }) => {
      const topic = await deleteTopic({ workspaceId: context.workspace.id, id: input.id })
      if (!topic) throw getMissingTopicError(input.id)

      return topic
    }),
}
