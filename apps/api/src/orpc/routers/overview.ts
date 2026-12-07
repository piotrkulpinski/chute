import { DEFAULT_OVERVIEW_PERIOD, OVERVIEW_PERIODS } from "@chute/core/deliverability"
import { z } from "zod"
import { getOverview } from "../../lib/overview"
import { authedProcedure, workspaceMiddleware } from "../procedures"
import { overviewOutput, workspaceInput } from "../schemas"

export const overviewRouter = {
  get: authedProcedure
    .meta({ scope: "send", readOnly: true })
    .route({
      method: "GET",
      path: "/workspaces/{workspace}/overview",
      operationId: "getOverview",
      summary: "Get a workspace's deliverability overview",
      description: [
        "Sends, deliveries, hard bounces and complaints per stream over the last 7, 30 or 90 days,",
        "day by day, with the rates AWS judges an account by and where they stand against its",
        "review and pause lines. For a signed-in person, also the latest sending status,",
        "enforcement status and quota of each stream's SES account, which every workspace on the",
        "stream shares. Needs the `send` scope.",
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
