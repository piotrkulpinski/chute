import {
  BROADCAST_BODY_MAX_LENGTH,
  BROADCAST_BODY_RULE,
  BROADCAST_PREHEADER_MAX_LENGTH,
  BROADCAST_STATUSES,
  BROADCAST_SUBJECT_MAX_LENGTH,
  BROADCAST_TEST_MAX_RECIPIENTS,
  getBroadcastBodyIssues,
} from "@chute/core/broadcasts"
import { hasControlCharacter, normalizeEmail } from "@chute/core/email"
import { readWorkspaceBranding } from "@chute/core/workspaces"
import { getBroadcastResults } from "@chute/database/broadcast-results"
import {
  approveBroadcast,
  type BroadcastMove,
  cancelBroadcast,
  countTopicSubscribers,
  createBroadcast,
  extendBroadcast,
  findBroadcast,
  listBroadcasts,
  pauseBroadcast,
  resumeBroadcast,
  scheduleBroadcast,
  updateBroadcast,
} from "@chute/database/broadcasts"
import {
  countBroadcastTestMessages,
  createBroadcastTestMessage,
  hasDeliveredMessage,
} from "@chute/database/messages"
import { findSegment } from "@chute/database/segments"
import { findTopicByKey } from "@chute/database/topics"
import type { findWorkspace } from "@chute/database/workspaces"
import { renderBroadcastEmail } from "@chute/layouts/broadcast-email"
import { ORPCError } from "@orpc/server"
import { HOUR_MS } from "@underpin/utils"
import { z } from "zod"
import { enqueueBroadcastApprovalNotice } from "../../jobs/notify-broadcast-approval"
import { enqueueSendBroadcast } from "../../jobs/send-broadcast"
import { enqueueSendEmail } from "../../jobs/send-email"
import { findRejectReason } from "../../lib/address-checks"
import { dryRunBroadcast, getSendIssues } from "../../lib/broadcast-sending"
import { getMarketingAccountState } from "../../lib/send-rate"
import { authedProcedure, personProcedure, workspaceMiddleware } from "../procedures"
import { messageOutput, workspaceInput } from "../schemas"

/**
 * A workspace's broadcasts: drafting, previewing, test sends and the request for approval. An
 * agent with `broadcasts:draft` does all of it. Approving and cancelling are a signed-in person's
 * alone, so nothing reaches a list without a person's yes.
 */

type Workspace = NonNullable<Awaited<ReturnType<typeof findWorkspace>>>

type Broadcast = NonNullable<Awaited<ReturnType<typeof findBroadcast>>>

const MAX_PER_PAGE = 100

/**
 * The most test copies a workspace sends in `TEST_WINDOW_MS`. A test reaches any address a
 * draft key names, so the limit keeps it from standing in for a send to a list.
 */
const TEST_COPIES_PER_WINDOW = 20

const TEST_WINDOW_MS = HOUR_MS

/** The tail of each workspace's queue of test sends, so one runs at a time per workspace. */
const TEST_QUEUES = new Map<string, Promise<unknown>>()

/**
 * Runs `task` after every earlier task of the workspace settled. The API runs as one process,
 * so this serialises a workspace's test sends everywhere they can start.
 */
async function runInWorkspaceQueue<T>(workspaceId: string, task: () => Promise<T>) {
  const previous = TEST_QUEUES.get(workspaceId) ?? Promise.resolve()
  const run = previous.then(task, task)
  const tail = run.catch(() => undefined)
  TEST_QUEUES.set(workspaceId, tail)

  try {
    return await run
  } finally {
    if (TEST_QUEUES.get(workspaceId) === tail) TEST_QUEUES.delete(workspaceId)
  }
}

/** The most a warm-up cap may name: far past any list Chute holds. */
const WARMUP_CAP_MAX = 10_000_000

const draftProcedure = authedProcedure.meta({ scope: "broadcasts:draft" })

const broadcastStatus = z.enum(BROADCAST_STATUSES)

const broadcastIdInput = workspaceInput.extend({
  id: z.string().min(1).describe("The broadcast's id (`bc_…`)."),
})

const subject = z
  .string()
  .trim()
  .min(1)
  .max(BROADCAST_SUBJECT_MAX_LENGTH)
  .refine(text => !hasControlCharacter(text), "Write the subject on one line.")

const preheader = z
  .string()
  .trim()
  .min(1)
  .max(BROADCAST_PREHEADER_MAX_LENGTH)
  .refine(text => !hasControlCharacter(text), "Write the preheader on one line.")
  .describe("The line an inbox shows after the subject.")

const body = z
  .string()
  .min(1)
  .max(BROADCAST_BODY_MAX_LENGTH)
  .superRefine((text, context) => {
    for (const issue of getBroadcastBodyIssues(text)) {
      context.addIssue({ code: "custom", message: `Line ${issue.line}: ${issue.message}` })
    }
  })
  .describe(BROADCAST_BODY_RULE)

const topic = z
  .string()
  .min(1)
  .describe("The key of the marketing topic whose subscribers get the broadcast.")

const segmentId = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .describe(
    "The id of a segment that narrows the topic's subscribers. Stored as given, and resolved when the broadcast sends.",
  )

const warmupCap = z
  .number()
  .int()
  .min(1)
  .max(WARMUP_CAP_MAX)
  .describe("The most recipients this send reaches, for a warm-up. Null reaches everyone selected.")

const scheduledAt = z.coerce
  .date()
  .describe("When to send, after approval. Null sends as soon as a person approves it.")

const broadcastFields = {
  preheader: preheader.nullable().optional(),
  topic: topic.nullable().optional(),
  segmentId: segmentId.nullable().optional(),
  warmupCap: warmupCap.nullable().optional(),
}

const broadcastSummaryOutput = z.object({
  id: z.string(),
  subject: z.string(),
  preheader: z.string().nullable(),
  status: broadcastStatus.describe(
    "`draft` while written, `awaiting_approval` once scheduled, `approved` or `scheduled` once a person approved it, then `sending`, `paused`, `sent`, or `cancelled`.",
  ),
  scheduledAt: z.date().nullable(),
  warmupCap: z.number().int().nullable(),
  segmentId: z.string().nullable(),
  topic: z.object({ id: z.string(), key: z.string(), name: z.string() }).nullable(),
  approvedAt: z.date().nullable(),
  approvedById: z.string().nullable().describe("The person who approved it."),
  cancelledAt: z.date().nullable(),
  statusReason: z.string().nullable().describe("Why it paused. Null in every other status."),
  recipientCount: z
    .number()
    .int()
    .nullable()
    .describe("How many recipients the send froze, one copy each. Null until it starts."),
  startedAt: z.date().nullable().describe("When its recipients were frozen."),
  sentAt: z.date().nullable().describe("When its last copy left the queue."),
  createdAt: z.date(),
  updatedAt: z.date().describe("Pass it to approve this version of the broadcast."),
  workspaceId: z.string(),
})

const broadcastOutput = broadcastSummaryOutput.extend({ body: z.string() })

const broadcastDetailOutput = broadcastOutput.extend({
  topicSubscribers: z
    .number()
    .int()
    .nullable()
    .describe(
      "How many active contacts are subscribed to the topic, the most the broadcast reaches before its segment and warm-up cap. Null without a topic.",
    ),
  sendIssues: z
    .array(z.string())
    .describe(
      "What stops the broadcast from being scheduled or approved. Empty when nothing does.",
    ),
})

const dryRunOutput = z.object({
  issues: z
    .array(z.string())
    .describe("What stops the send. With any, the counts are zero and nothing was walked."),
  audience: z
    .number()
    .int()
    .describe("Contacts the topic, or the segment, selects before the checks."),
  previous: z
    .number()
    .int()
    .describe("Contacts of the audience that already hold a copy, from an earlier cohort."),
  excluded: z
    .object({
      notActive: z.number().int().describe("Contacts that are not `active`."),
      notSubscribed: z.number().int().describe("Segment contacts not subscribed to the topic."),
      suppressed: z.number().int().describe("Addresses on a suppression list."),
      blocked: z.number().int().describe("Addresses or domains blocked for every workspace."),
    })
    .describe("Contacts of the audience the send leaves out, by the first check each fails."),
  capped: z
    .number()
    .int()
    .describe("Sendable contacts the warm-up cap leaves for a later cohort (`extendBroadcast`)."),
  recipients: z.number().int().describe("Copies the send would queue now."),
  copies: z
    .number()
    .int()
    .describe("Copies built with their own unsubscribe link and headers, without calling SES."),
  sendRate: z.number().describe("Copies a second the marketing account allows."),
  estimatedSeconds: z.number().int().describe("How long the send takes at that rate."),
})

const resultsOutput = z.object({
  recipients: z.number().int().describe("Copies frozen, one per recipient, over every cohort."),
  sent: z.number().int().describe("Copies SES accepted."),
  delivered: z.number().int().describe("Copies the recipient's mail server accepted."),
  bounced: z.number().int().describe("Copies with a permanent (hard) bounce."),
  complained: z.number().int().describe("Copies the recipient marked as spam."),
  clicked: z
    .number()
    .int()
    .describe("Recipients who clicked at least one link, each counted once."),
  unsubscribed: z
    .number()
    .int()
    .describe(
      "Recipients who left the topic through the unsubscribe link or their preferences after this copy, before a later copy for the topic reached them.",
    ),
  failed: z.number().int().describe("Copies SES refused, or that could not go out."),
  queued: z.number().int().describe("Copies still waiting to be sent."),
})

const previewOutput = z.object({
  subject: z.string(),
  preheader: z.string().nullable(),
  html: z.string(),
  text: z.string(),
})

/** The marketing topic a key names, or a 400 for a key the workspace lacks or a notification topic. */
async function findMarketingTopicId(workspaceId: string, key: string | null | undefined) {
  if (key === undefined || key === null) return key

  const found = await findTopicByKey(workspaceId, key)
  if (!found) {
    throw new ORPCError("BAD_REQUEST", { message: `The workspace has no topic "${key}".` })
  }
  if (found.kind !== "marketing") {
    throw new ORPCError("BAD_REQUEST", {
      message: `The topic "${key}" is a notification topic. A broadcast goes to a marketing topic.`,
    })
  }

  return found.id
}

/** The broadcast after a move, or the refusal that says why the move did not happen. */
function getMoved<T>(move: BroadcastMove<T>, id: string, action: string) {
  if ("broadcast" in move) return move.broadcast

  if (move.error === "not_found") {
    throw new ORPCError("NOT_FOUND", { message: `No broadcast "${id}".` })
  }

  if (move.error === "changed") {
    throw new ORPCError("CONFLICT", {
      message: "The broadcast changed since it was read. Read it again before you approve it.",
    })
  }

  throw new ORPCError("CONFLICT", {
    message: `A broadcast that is ${move.status} cannot ${action}.`,
  })
}

async function getBroadcast(workspaceId: string, id: string) {
  const broadcast = await findBroadcast({ workspaceId, id })
  if (!broadcast) throw new ORPCError("NOT_FOUND", { message: `No broadcast "${id}".` })

  return broadcast
}

async function assertSendable(workspace: Workspace, broadcast: Broadcast) {
  const issues = await getSendIssues(workspace, broadcast)
  if (issues.length > 0) throw new ORPCError("BAD_REQUEST", { message: issues.join(" ") })
}

interface PreviewContent {
  subject: string
  preheader?: string | null
  body: string
}

/** The content as the workspace's layout renders it, without an unsubscribe link. */
async function renderPreview(workspace: Workspace, content: PreviewContent) {
  const branding = readWorkspaceBranding(workspace.branding)
  const email = await renderBroadcastEmail({
    layoutKey: workspace.layoutKey,
    branding: { ...branding, name: branding.name ?? workspace.name },
    subject: content.subject,
    preheader: content.preheader,
    body: content.body,
  })

  return { ...email, preheader: content.preheader ?? null }
}

export const broadcastsRouter = {
  list: draftProcedure
    .meta({ readOnly: true })
    .route({
      method: "GET",
      path: "/workspaces/{workspace}/broadcasts",
      operationId: "listBroadcasts",
      summary: "List a workspace's broadcasts",
      description:
        "Newest first, one page at a time, without their bodies. Filter by status. Needs the `broadcasts:draft` scope.",
    })
    .input(
      workspaceInput.extend({
        // One status arrives as a plain query value, several as `status[]=a&status[]=b`.
        status: z
          .union([
            z.array(broadcastStatus).max(BROADCAST_STATUSES.length),
            broadcastStatus.transform(status => [status]),
          ])
          .optional()
          .describe("Only broadcasts in one of these statuses."),
        page: z.coerce.number().int().min(1).default(1),
        perPage: z.coerce.number().int().min(1).max(MAX_PER_PAGE).default(50),
      }),
    )
    .use(workspaceMiddleware)
    .output(z.object({ data: z.array(broadcastSummaryOutput), total: z.number().int() }))
    .handler(async ({ input, context }) => {
      return await listBroadcasts({
        workspaceId: context.workspace.id,
        statuses: input.status,
        page: input.page,
        perPage: input.perPage,
      })
    }),

  get: draftProcedure
    .meta({ readOnly: true })
    .route({
      method: "GET",
      path: "/workspaces/{workspace}/broadcasts/{id}",
      operationId: "getBroadcast",
      summary: "Get a broadcast",
      description: [
        "The broadcast with its body, how many contacts its topic reaches, and what still stops",
        "it from being scheduled. Needs the `broadcasts:draft` scope.",
      ].join(" "),
    })
    .input(broadcastIdInput)
    .use(workspaceMiddleware)
    .output(broadcastDetailOutput)
    .handler(async ({ input, context: { workspace } }) => {
      const broadcast = await getBroadcast(workspace.id, input.id)
      const topicSubscribers = broadcast.topic
        ? await countTopicSubscribers(workspace.id, broadcast.topic.id)
        : null

      return {
        ...broadcast,
        topicSubscribers,
        sendIssues: await getSendIssues(workspace, broadcast),
      }
    }),

  results: draftProcedure
    .meta({ readOnly: true })
    .route({
      method: "GET",
      path: "/workspaces/{workspace}/broadcasts/{id}/results",
      operationId: "getBroadcastResults",
      summary: "Get a broadcast's results",
      description: [
        "What the broadcast's copies came to: recipients, sent, delivered, hard bounces,",
        "complaints, recipients who clicked, recipients who unsubscribed, failed and queued.",
        "All zero before it starts. Needs the `broadcasts:draft` scope.",
      ].join(" "),
    })
    .input(broadcastIdInput)
    .use(workspaceMiddleware)
    .output(resultsOutput)
    .handler(async ({ input, context: { workspace } }) => {
      const broadcast = await getBroadcast(workspace.id, input.id)
      return await getBroadcastResults(broadcast.id)
    }),

  create: draftProcedure
    .route({
      method: "POST",
      path: "/workspaces/{workspace}/broadcasts",
      successStatus: 201,
      operationId: "createBroadcast",
      summary: "Draft a broadcast",
      description: [
        "Stores a `draft`. Nothing is sent: test it with `sendBroadcastTest`, then ask for",
        "approval with `scheduleBroadcast`. Needs the `broadcasts:draft` scope.",
      ].join(" "),
    })
    .input(workspaceInput.extend({ subject, body, ...broadcastFields }).strict())
    .use(workspaceMiddleware)
    .output(broadcastOutput)
    .handler(async ({ input, context: { workspace } }) => {
      const topicId = await findMarketingTopicId(workspace.id, input.topic)

      return await createBroadcast({
        workspaceId: workspace.id,
        subject: input.subject,
        preheader: input.preheader,
        body: input.body,
        topicId,
        segmentId: input.segmentId,
        warmupCap: input.warmupCap,
      })
    }),

  update: draftProcedure
    .route({
      method: "PATCH",
      path: "/workspaces/{workspace}/broadcasts/{id}",
      operationId: "updateBroadcast",
      summary: "Change a broadcast",
      description: [
        "Changes a `draft`, or one `awaiting_approval`, which moves back to `draft`: a person",
        "approves only what was scheduled, so schedule it again after a change. A field left",
        "out keeps its value, and null clears it. Any other status answers 409. Needs the",
        "`broadcasts:draft` scope.",
      ].join(" "),
    })
    .input(
      broadcastIdInput
        .extend({ subject: subject.optional(), body: body.optional(), ...broadcastFields })
        .strict(),
    )
    .use(workspaceMiddleware)
    .output(broadcastOutput)
    .handler(async ({ input, context: { workspace } }) => {
      const topicId = await findMarketingTopicId(workspace.id, input.topic)
      const move = await updateBroadcast(
        { workspaceId: workspace.id, id: input.id },
        {
          subject: input.subject,
          preheader: input.preheader,
          body: input.body,
          topicId,
          segmentId: input.segmentId,
          warmupCap: input.warmupCap,
        },
      )

      return getMoved(move, input.id, "change")
    }),

  preview: draftProcedure
    .meta({ readOnly: true })
    .route({
      method: "GET",
      path: "/workspaces/{workspace}/broadcasts/{id}/preview",
      operationId: "previewBroadcast",
      summary: "Preview a broadcast",
      description: [
        "The HTML and plain-text bodies in the workspace's layout, as a reader gets them but",
        "for the unsubscribe link each copy adds. Needs the `broadcasts:draft` scope.",
      ].join(" "),
    })
    .input(broadcastIdInput)
    .use(workspaceMiddleware)
    .output(previewOutput)
    .handler(async ({ input, context: { workspace } }) => {
      return await renderPreview(workspace, await getBroadcast(workspace.id, input.id))
    }),

  render: draftProcedure
    .meta({ readOnly: true, idempotent: true })
    .route({
      method: "POST",
      path: "/workspaces/{workspace}/broadcasts/preview",
      operationId: "renderBroadcastPreview",
      summary: "Preview content before it is stored",
      description: [
        "Renders a subject, preheader and body in the workspace's layout without storing",
        "anything, for an editor's live preview. Needs the `broadcasts:draft` scope.",
      ].join(" "),
    })
    .input(
      workspaceInput.extend({ subject, preheader: preheader.nullable().optional(), body }).strict(),
    )
    .use(workspaceMiddleware)
    .output(previewOutput)
    .handler(async ({ input, context: { workspace } }) => await renderPreview(workspace, input)),

  sendTest: draftProcedure
    .route({
      method: "POST",
      path: "/workspaces/{workspace}/broadcasts/{id}/test",
      operationId: "sendBroadcastTest",
      summary: "Send test copies of a broadcast",
      description: [
        `Sends the broadcast as it stands to up to ${BROADCAST_TEST_MAX_RECIPIENTS} addresses`,
        "through the marketing stream, without an unsubscribe link, in any status. Each address",
        "passes the suppression lists and the address checks: a refused one is stored `failed`",
        "with its `rejectReason`, a suppressed one `skipped`, and neither is sent. Read each",
        `outcome with \`getEmail\`. A workspace sends ${TEST_COPIES_PER_WINDOW} test copies an hour`,
        "at most, and more answer 429. Needs the workspace's marketing sender and the",
        "`broadcasts:draft` scope.",
      ].join(" "),
    })
    .input(
      broadcastIdInput.extend({
        to: z
          .array(z.string().trim().min(1).max(320))
          .min(1)
          .max(BROADCAST_TEST_MAX_RECIPIENTS)
          .describe("The addresses to send a test copy to."),
      }),
    )
    .use(workspaceMiddleware)
    .output(z.object({ data: z.array(messageOutput) }))
    .handler(async ({ input, context: { workspace } }) => {
      const from = workspace.marketingFrom
      if (!from) {
        throw new ORPCError("BAD_REQUEST", {
          message: "Set the workspace's marketing sender first: a test goes out as it.",
        })
      }

      const broadcast = await getBroadcast(workspace.id, input.id)
      const recipients = [...new Set(input.to.map(normalizeEmail))]
      const email = await renderPreview(workspace, broadcast)

      // The count and the copies it allows run under one lock, so two calls at once cannot
      // both pass the limit.
      const data = await runInWorkspaceQueue(workspace.id, async () => {
        const since = new Date(Date.now() - TEST_WINDOW_MS)
        const sent = await countBroadcastTestMessages(workspace.id, since)
        if (sent + recipients.length > TEST_COPIES_PER_WINDOW) {
          throw new ORPCError("TOO_MANY_REQUESTS", {
            message: `A workspace sends ${TEST_COPIES_PER_WINDOW} test copies an hour at most, and ${sent} went out in the last hour. Try again later.`,
          })
        }

        const messages = []
        for (const to of recipients) {
          const rejectReason = await findRejectReason(to, {
            checkDisposable: !(await hasDeliveredMessage(workspace.id, to)),
          })
          const { message } = await createBroadcastTestMessage({
            workspaceId: workspace.id,
            to,
            from,
            replyTo: workspace.marketingReplyTo ?? undefined,
            subject: email.subject,
            html: email.html,
            text: email.text,
            rejectReason,
            enqueue: enqueueSendEmail,
          })
          messages.push(message)
        }

        return messages
      })

      return { data }
    }),

  schedule: draftProcedure
    .route({
      method: "POST",
      path: "/workspaces/{workspace}/broadcasts/{id}/schedule",
      operationId: "scheduleBroadcast",
      summary: "Ask for a broadcast's approval",
      description: [
        "Moves a `draft` to `awaiting_approval` and tells the alert channels. It sends only",
        "after a person approves it in the web app, at `scheduledAt` or at once without one.",
        "The workspace needs a marketing sender and domain, and the broadcast a topic and a",
        "body whose blocks all read: `getBroadcast` lists what is missing in `sendIssues`.",
        "Needs the `broadcasts:draft` scope.",
      ].join(" "),
    })
    .input(broadcastIdInput.extend({ scheduledAt: scheduledAt.nullable().default(null) }))
    .use(workspaceMiddleware)
    .output(broadcastOutput)
    .handler(async ({ input, context: { workspace } }) => {
      if (input.scheduledAt && input.scheduledAt.getTime() <= Date.now()) {
        throw new ORPCError("BAD_REQUEST", {
          message: "Pick a `scheduledAt` in the future, or leave it out to send once approved.",
        })
      }

      await assertSendable(workspace, await getBroadcast(workspace.id, input.id))

      const key = { workspaceId: workspace.id, id: input.id }
      const move = await scheduleBroadcast(key, input.scheduledAt, (transaction, broadcastId) =>
        enqueueBroadcastApprovalNotice(transaction, { workspaceId: workspace.id, broadcastId }),
      )

      return getMoved(move, input.id, "be scheduled")
    }),

  // Person-only, so off every API key and the MCP server: approving sends the broadcast to a
  // list, which only a person signed in to the web app decides.
  approve: personProcedure
    .meta({ scope: "broadcasts:approve" })
    .route({
      method: "POST",
      path: "/workspaces/{workspace}/broadcasts/{id}/approve",
      operationId: "approveBroadcast",
      summary: "Approve a broadcast",
      description: [
        "Approves a broadcast `awaiting_approval` in the version `updatedAt` names: one changed",
        "since answers 409. It moves to `scheduled` when `scheduledAt` is ahead, and to",
        "`approved`, to send at once, without one. A `scheduledAt` that passed answers 409, so",
        "a late approval never sends at a time nobody picked: move it back to a draft and",
        "schedule it again. Only a signed-in person may do this.",
      ].join(" "),
    })
    .input(
      broadcastIdInput.extend({
        updatedAt: z.coerce.date().describe("The `updatedAt` of the version the person reviewed."),
      }),
    )
    .use(workspaceMiddleware)
    .output(broadcastOutput)
    .handler(async ({ input, context: { workspace, userId } }) => {
      const current = await getBroadcast(workspace.id, input.id)
      await assertSendable(workspace, current)
      if (current.scheduledAt && current.scheduledAt.getTime() <= Date.now()) {
        throw new ORPCError("CONFLICT", {
          message: "Its send time passed. Move it back to a draft and schedule it for a new time.",
        })
      }

      const move = await approveBroadcast({
        workspaceId: workspace.id,
        id: input.id,
        userId,
        updatedAt: input.updatedAt,
      })

      return getMoved(move, input.id, "be approved")
    }),

  // Person-only: cancelling ends a broadcast for good, which a person decides.
  cancel: personProcedure
    .route({
      method: "POST",
      path: "/workspaces/{workspace}/broadcasts/{id}/cancel",
      operationId: "cancelBroadcast",
      summary: "Cancel a broadcast",
      description: [
        "Ends a broadcast that has not started sending, or one that is paused. This cannot be",
        "undone. Only a signed-in person may do this.",
      ].join(" "),
    })
    .input(broadcastIdInput)
    .use(workspaceMiddleware)
    .output(broadcastOutput)
    .handler(async ({ input, context: { workspace } }) => {
      const move = await cancelBroadcast({ workspaceId: workspace.id, id: input.id })
      return getMoved(move, input.id, "be cancelled")
    }),

  dryRun: draftProcedure
    .meta({ readOnly: true })
    .route({
      method: "GET",
      path: "/workspaces/{workspace}/broadcasts/{id}/dry-run",
      operationId: "dryRunBroadcast",
      summary: "Dry-run a broadcast's send",
      description: [
        "Walks the whole send against the database as it stands now, in any status, without",
        "writing anything or calling SES: the checks, who the topic and the segment select,",
        "who the send leaves out and why, the warm-up cap, the copy and each recipient's",
        "unsubscribe link. Answers the counts and the time the send takes at the marketing",
        "account's rate. Needs the `broadcasts:draft` scope.",
      ].join(" "),
    })
    .input(broadcastIdInput)
    .use(workspaceMiddleware)
    .output(dryRunOutput)
    .handler(async ({ input, context: { workspace } }) => {
      const broadcast = await getBroadcast(workspace.id, input.id)
      const { sendRate } = await getMarketingAccountState()

      return await dryRunBroadcast(workspace, broadcast, sendRate)
    }),

  // Person-only: each warm-up cohort reaches a list, which only a person approves.
  extend: personProcedure
    .meta({ scope: "broadcasts:approve" })
    .route({
      method: "POST",
      path: "/workspaces/{workspace}/broadcasts/{id}/extend",
      operationId: "extendBroadcast",
      summary: "Send a broadcast to its next warm-up cohort",
      description: [
        "Raises the warm-up cap of a `sent` broadcast and approves the larger send: it moves",
        "back to `approved`, and the sender adds only contacts that hold no copy, up to the new",
        "cap in all, so nobody gets it twice. The cap must be above the recipients it reached,",
        "and a segment edited since the approval answers 409.",
        "Only a signed-in person may do this.",
      ].join(" "),
    })
    .input(broadcastIdInput.extend({ warmupCap }))
    .use(workspaceMiddleware)
    .output(broadcastOutput)
    .handler(async ({ input, context: { workspace, userId } }) => {
      const current = await getBroadcast(workspace.id, input.id)
      await assertSendable(workspace, current)
      if (input.warmupCap <= (current.recipientCount ?? 0)) {
        throw new ORPCError("BAD_REQUEST", {
          message: `Pick a cap above the ${current.recipientCount ?? 0} recipients it reached.`,
        })
      }

      // The segment is held only until a send ends, so a later edit would quietly change the
      // audience a person approved. A cohort after that edit goes out as a new broadcast.
      const segment = current.segmentId
        ? await findSegment({ workspaceId: workspace.id, id: current.segmentId })
        : undefined
      if (segment && current.approvedAt && segment.updatedAt > current.approvedAt) {
        throw new ORPCError("CONFLICT", {
          message: `The segment "${segment.name}" changed after this broadcast was approved. Send the next cohort as a new broadcast.`,
        })
      }

      const move = await extendBroadcast({
        workspaceId: workspace.id,
        id: input.id,
        userId,
        warmupCap: input.warmupCap,
      })
      return getMoved(move, input.id, "be extended")
    }),

  // Person-only: pausing holds a send to a list, which only a person decides to resume.
  pause: personProcedure
    .route({
      method: "POST",
      path: "/workspaces/{workspace}/broadcasts/{id}/pause",
      operationId: "pauseBroadcast",
      summary: "Pause a broadcast",
      description: [
        "Stops a broadcast that is `sending`. Its queued copies wait until a person resumes it",
        "or cancels it. Only a signed-in person may do this.",
      ].join(" "),
    })
    .input(broadcastIdInput)
    .use(workspaceMiddleware)
    .output(broadcastOutput)
    .handler(async ({ input, context: { workspace } }) => {
      const move = await pauseBroadcast(
        { workspaceId: workspace.id, id: input.id },
        "A person paused it.",
      )
      return getMoved(move, input.id, "be paused")
    }),

  // Person-only: resuming sends to a list again, which only a person decides.
  resume: personProcedure
    .meta({ scope: "broadcasts:approve" })
    .route({
      method: "POST",
      path: "/workspaces/{workspace}/broadcasts/{id}/resume",
      operationId: "resumeBroadcast",
      summary: "Resume a paused broadcast",
      description: [
        "Sends the rest of a `paused` broadcast: its queued copies go out from where it",
        "stopped, and none twice. One that paused before its first copy starts as if just",
        "approved. Check first that SES sends again when SES paused it. Only a signed-in",
        "person may do this.",
      ].join(" "),
    })
    .input(broadcastIdInput)
    .use(workspaceMiddleware)
    .output(broadcastOutput)
    .handler(async ({ input, context: { workspace } }) => {
      const key = { workspaceId: workspace.id, id: input.id }
      const broadcast = getMoved(await resumeBroadcast(key), input.id, "be resumed")
      if (broadcast.status === "sending") {
        await enqueueSendBroadcast({ workspaceId: workspace.id, broadcastId: broadcast.id })
      }

      return broadcast
    }),
}
