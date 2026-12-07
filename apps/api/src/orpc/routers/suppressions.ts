import {
  createSuppression,
  listSuppressions,
  removeSuppression,
} from "@chute/database/suppressions"
import { ORPCError } from "@orpc/server"
import { z } from "zod"
import { authedProcedure, personProcedure, workspaceMiddleware } from "../procedures"
import { suppressionOutput, suppressionReason, workspaceInput } from "../schemas"

/**
 * A workspace's suppression list: the addresses it never sends to. The list holds the
 * workspace's own rows and the account-wide ones, which hold in every workspace.
 */

const MAX_PER_PAGE = 100

export const suppressionsRouter = {
  list: authedProcedure
    .meta({ scope: "contacts", readOnly: true })
    .route({
      method: "GET",
      path: "/workspaces/{workspace}/suppressions",
      operationId: "listSuppressions",
      summary: "List a workspace's suppressed addresses",
      description: [
        "The workspace's own suppressions and the account-wide ones (`workspaceId` null), such",
        "as every permanent bounce. Newest first, one page at a time, with how many match across",
        "every page. Search by part of the address and filter by reason. Needs the `contacts`",
        "scope.",
      ].join(" "),
    })
    .input(
      workspaceInput.extend({
        query: z.string().trim().max(320).optional().describe("Part of the address."),
        // One reason arrives as a plain query value, several as `reason[]=a&reason[]=b`.
        reason: z
          .union([
            z.array(suppressionReason).max(suppressionReason.options.length),
            suppressionReason.transform(reason => [reason]),
          ])
          .optional()
          .describe("Only suppressions with one of these reasons."),
        page: z.coerce.number().int().min(1).default(1),
        perPage: z.coerce.number().int().min(1).max(MAX_PER_PAGE).default(50),
      }),
    )
    .use(workspaceMiddleware)
    .output(z.object({ data: z.array(suppressionOutput), total: z.number().int() }))
    .handler(async ({ input, context }) => {
      return await listSuppressions({
        workspaceId: context.workspace.id,
        query: input.query,
        reasons: input.reason,
        page: input.page,
        perPage: input.perPage,
      })
    }),

  create: authedProcedure
    .meta({ scope: "admin", idempotent: true })
    .route({
      method: "POST",
      path: "/workspaces/{workspace}/suppressions",
      operationId: "createSuppression",
      summary: "Suppress an address",
      outputStructure: "detailed",
      description: [
        "Adds an address that bounced or complained elsewhere, such as in an app that sent",
        "through SES itself, with the same effects as one SES reports. A bounce is account-wide:",
        "every workspace stops sending to the address, and its contacts there become `bounced`.",
        "A complaint holds in this workspace only, marks the contact `complained` and",
        "unsubscribes it from every topic. A contact created later starts in that status.",
        "Answers 201 with a new suppression and 200 with the one the address already has, which",
        "takes the stronger reason: complaint over bounce over manual. Needs the `admin` scope.",
      ].join(" "),
    })
    .input(
      workspaceInput.extend({
        email: z.email().describe("The suppressed address. Stored lowercased."),
        reason: z
          .enum(["bounce", "complaint"])
          .describe("`bounce` for a hard bounce, `complaint` for a spam complaint."),
        note: z
          .string()
          .trim()
          .min(1)
          .max(500)
          .optional()
          .describe("Where the address came from, such as the app it was imported from."),
      }),
    )
    .use(workspaceMiddleware)
    .output(
      z.union([
        z.object({ status: z.literal(201), body: suppressionOutput }),
        z.object({ status: z.literal(200), body: suppressionOutput }),
      ]),
    )
    .handler(async ({ input, context }) => {
      const { suppression, created } = await createSuppression({
        workspaceId: context.workspace.id,
        email: input.email,
        reason: input.reason,
        note: input.note,
      })

      return created
        ? { status: 201 as const, body: suppression }
        : { status: 200 as const, body: suppression }
    }),

  // Person-only, so off every API key and the MCP server: sending to an address that bounced or
  // complained risks the account's reputation, which a person decides and signs with a reason.
  remove: personProcedure
    .route({
      method: "POST",
      path: "/workspaces/{workspace}/suppressions/{id}/remove",
      operationId: "removeSuppression",
      summary: "Remove a suppressed address",
      description: [
        "Lets the workspace send to the address again and logs who removed it and why. Removing",
        "an account-wide suppression lets every workspace send to it again.",
        "A bounced contact becomes active, in every workspace for an account-wide one. A",
        "complaint's opt-out stays: the contact stays",
        "complained, or is created complained when the address has none, so no topic counts it.",
        "Only a signed-in person may do this.",
      ].join(" "),
    })
    .input(
      workspaceInput.extend({
        id: z.string().min(1).describe("The suppression's id."),
        note: z
          .string()
          .trim()
          .min(1)
          .max(500)
          .describe("Why the address may receive email again."),
      }),
    )
    .use(workspaceMiddleware)
    .output(z.object({ id: z.string(), email: z.string() }))
    .handler(async ({ input, context }) => {
      const removal = await removeSuppression({
        workspaceId: context.workspace.id,
        id: input.id,
        note: input.note,
        userId: context.userId,
      })
      if (!removal) throw new ORPCError("NOT_FOUND", { message: `No suppression "${input.id}".` })

      return { id: input.id, email: removal.email }
    }),
}
