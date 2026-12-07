import { findMessageWithEvents, listMessages } from "@chute/database/messages"
import { ORPCError } from "@orpc/server"
import { z } from "zod"
import { authedProcedure, workspaceMiddleware } from "../procedures"
import {
  messageDetailOutput,
  messageOutput,
  messageStatus,
  stream,
  workspaceInput,
} from "../schemas"

/** The delivery log: every message a workspace sent or tried to send, and what happened to it. */

const MAX_PER_PAGE = 100

const readProcedure = authedProcedure.meta({ scope: "send", readOnly: true })

const listMessagesInput = workspaceInput.extend({
  query: z
    .string()
    .trim()
    .max(320)
    .optional()
    .describe("A message id or an SES message id, or part of the recipient's address."),
  stream: stream.optional(),
  // One status arrives as a plain query value, several as `status[]=a&status[]=b`.
  status: z
    .union([
      z.array(messageStatus).max(messageStatus.options.length),
      messageStatus.transform(status => [status]),
    ])
    .optional()
    .describe("Only messages in one of these statuses."),
  to: z.email().optional().describe("Only messages to this address, such as a contact's."),
  since: z.coerce.date().optional().describe("Only messages created at or after this time."),
  page: z.coerce.number().int().min(1).default(1),
  perPage: z.coerce.number().int().min(1).max(MAX_PER_PAGE).default(50),
})

export const messagesRouter = {
  list: readProcedure
    .route({
      method: "GET",
      path: "/workspaces/{workspace}/messages",
      operationId: "listMessages",
      summary: "List a workspace's messages",
      description: [
        "Newest first, one page at a time, with how many match across every page.",
        "Filter by stream, status and creation time, or search by id or recipient.",
        "Needs the `send` scope.",
      ].join(" "),
    })
    .input(listMessagesInput)
    .use(workspaceMiddleware)
    .output(z.object({ data: z.array(messageOutput), total: z.number().int() }))
    .handler(async ({ input, context }) => {
      return await listMessages({
        workspaceId: context.workspace.id,
        query: input.query,
        stream: input.stream,
        statuses: input.status,
        to: input.to,
        since: input.since,
        page: input.page,
        perPage: input.perPage,
      })
    }),

  get: readProcedure
    .route({
      method: "GET",
      path: "/workspaces/{workspace}/messages/{id}",
      operationId: "getMessage",
      summary: "Get a message with its events",
      description: [
        "The message and every SES event it collected, oldest first.",
        "The bodies come back only to a person signed in to the web app: an API key gets null,",
        "since a body may hold a live sign-in link. Needs the `send` scope.",
      ].join(" "),
    })
    .input(workspaceInput.extend({ id: z.string().min(1).describe("The message's id.") }))
    .use(workspaceMiddleware)
    .output(messageDetailOutput)
    .handler(async ({ input, context }) => {
      const message = await findMessageWithEvents({
        workspaceId: context.workspace.id,
        id: input.id,
      })
      if (!message) throw new ORPCError("NOT_FOUND", { message: `No message "${input.id}".` })
      if (context.caller.kind === "person") return message

      return { ...message, html: null, text: null }
    }),
}
