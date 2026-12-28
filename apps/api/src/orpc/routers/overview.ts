import { DEFAULT_OVERVIEW_PERIOD, OVERVIEW_PERIODS } from "@chute/core/deliverability"
import { z } from "zod"
import { getOverview } from "../../lib/overview"
import { authedProcedure, workspaceMiddleware } from "../procedures"
import { overviewOutput, workspaceInput } from "../schemas"

export const overviewRouter = {
  get: authedProcedure
    .meta({ scope: "send" })
    .route({
      method: "GET",
      path: "/workspaces/{workspace}/overview",
      operationId: "getOverview",
      summary: "Get a workspace's deliverability overview",
      description: [
        "Sends, deliveries, hard bounces and complaints per stream over the last 7, 30 or 90 days,",
        "day by day, with the workspace's own rates. Every workspace on a stream shares its SES",
        "account, and AWS judges the whole account. For a signed-in person, also the account's",
        "figures over the same period, where its rates stand against AWS's review and pause lines,",
        "and its latest sending status, enforcement status and quota. Needs the `send` scope.",
      ].join(" "),
    })
    .input(
      workspaceInput.extend({
        period: z.coerce
          .number()
          .pipe(z.literal([...OVERVIEW_PERIODS]))
          .default(DEFAULT_OVERVIEW_PERIOD)
          .describe("The number of days up to today, today included: 7, 30 or 90."),
      }),
    )
    .use(workspaceMiddleware)
    .output(overviewOutput)
    .handler(async ({ input, context }) => {
      return await getOverview({
        workspaceId: context.workspace.id,
        period: input.period,
        // A key belongs to one workspace, and the account's figures cover every workspace.
        withAccounts: context.caller.kind === "person",
      })
    }),
}
