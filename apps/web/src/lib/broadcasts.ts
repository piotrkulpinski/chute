import {
  BROADCAST_BODY_MAX_LENGTH,
  BROADCAST_PREHEADER_MAX_LENGTH,
  BROADCAST_STATUSES,
  BROADCAST_SUBJECT_MAX_LENGTH,
  type BroadcastStatus,
  getBroadcastBodyIssues,
} from "@chute/core/broadcasts"
import { keepPreviousData, type QueryClient } from "@tanstack/react-query"
import { formatDateTime } from "@underpin/utils"
import { z } from "zod"
import { orpc } from "~/lib/api"
import type { AppInputs, AppOutputs } from "~/lib/api-contract"
import { createPagedTableSearch, getEnumListParam, getPageInput } from "~/lib/data-tables"
import { getEnumValues, isOneOf } from "~/lib/enums"
import type { ToneLabel } from "~/lib/tone"

/** One broadcast as the list shows it, without its body. */
export type BroadcastSummary = AppOutputs["broadcasts"]["list"]["data"][number]

/** One broadcast with its body, its reach and what stops it from sending. */
export type Broadcast = AppOutputs["broadcasts"]["get"]

/** Each status as a badge shows it: waiting on a person is amber, a yes and a sent one green. */
export const BROADCAST_STATUS_COPY = {
  draft: { label: "Draft", tone: "neutral" },
  awaiting_approval: { label: "Awaiting approval", tone: "warning" },
  approved: { label: "Approved", tone: "success" },
  scheduled: { label: "Scheduled", tone: "success" },
  sending: { label: "Sending", tone: "neutral" },
  paused: { label: "Paused", tone: "warning" },
  sent: { label: "Sent", tone: "success" },
  cancelled: { label: "Cancelled", tone: "neutral" },
} as const satisfies Record<BroadcastStatus, ToneLabel>

/**
 * When the broadcast sends: its time, "Once approved" while it waits for or has its approval
 * without one, and "–" for a draft or a broadcast that ended.
 */
export function formatSendTime({
  status,
  scheduledAt,
}: Pick<BroadcastSummary, "status" | "scheduledAt">) {
  if (scheduledAt) return formatDateTime(scheduledAt)
  return status === "awaiting_approval" || status === "approved" ? "Once approved" : "–"
}

export const STATUS_OPTIONS = BROADCAST_STATUSES.map(value => ({
  value,
  label: BROADCAST_STATUS_COPY[value].label,
}))

// Bookmarked views can include several statuses, even when they have a single label.
export const BROADCAST_VIEW_STATUSES = {
  all: undefined,
  drafts: ["draft"],
  approval: ["awaiting_approval"],
  upcoming: ["approved", "scheduled", "sending", "paused"],
  sent: ["sent"],
  cancelled: ["cancelled"],
} satisfies Record<string, BroadcastStatus[] | undefined>

export const BROADCASTS_TABLE = createPagedTableSearch({
  readFilters: ({ status }: { status?: BroadcastStatus[] }) => ({ status: status ?? [] }),
  writeFilters: filters => {
    const statuses = filters.status?.filter(status => isOneOf(BROADCAST_STATUSES, status)) ?? []
    return { status: statuses.length > 0 ? statuses : undefined }
  },
})

export const broadcastsSearchSchema = BROADCASTS_TABLE.schema.extend({
  status: getEnumListParam(BROADCAST_STATUSES),
  view: z.enum(getEnumValues(BROADCAST_VIEW_STATUSES)).optional().catch(undefined),
})

type BroadcastsSearch = z.infer<typeof broadcastsSearchSchema>

export function broadcastsQuery(workspace: string, search: BroadcastsSearch) {
  const state = BROADCASTS_TABLE.read(search)
  const input: AppInputs["broadcasts"]["list"] = {
    workspace,
    ...getPageInput(state),
    query: state.search,
    status: search.status,
  }

  return orpc.broadcasts.list.queryOptions({
    input,
    placeholderData: keepPreviousData,
    select: ({ data, total }) => ({ items: data, total }),
  })
}

/** One broadcast with its body. */
export function broadcastQuery(workspace: string, id: string) {
  return orpc.broadcasts.get.queryOptions({ input: { workspace, id } })
}

/** What a broadcast's copies came to. */
export function broadcastResultsQuery(workspace: string, id: string) {
  return orpc.broadcasts.results.queryOptions({ input: { workspace, id } })
}

/** A broadcast change stales the list and every broadcast's page. */
export async function invalidateBroadcasts(queryClient: QueryClient) {
  await queryClient.invalidateQueries({ queryKey: orpc.broadcasts.key() })
}

/** The editor's fields. An empty preheader, topic or cap means the broadcast has none. */
export const broadcastFormSchema = z.object({
  subject: z.string().trim().min(1, "Write a subject.").max(BROADCAST_SUBJECT_MAX_LENGTH),
  preheader: z.string().trim().max(BROADCAST_PREHEADER_MAX_LENGTH),
  body: z
    .string()
    .min(1, "Write the body.")
    .max(BROADCAST_BODY_MAX_LENGTH)
    .superRefine((text, context) => {
      for (const issue of getBroadcastBodyIssues(text)) {
        context.addIssue({ code: "custom", message: `Line ${issue.line}: ${issue.message}` })
      }
    }),
  topic: z.string(),
  warmupCap: z.number().int().min(1).nullable(),
})

export type BroadcastFormValues = z.infer<typeof broadcastFormSchema>

/** The editor's values for a stored broadcast, or for a new one. */
export function getBroadcastFormValues(broadcast?: Broadcast): BroadcastFormValues {
  return {
    subject: broadcast?.subject ?? "",
    preheader: broadcast?.preheader ?? "",
    body: broadcast?.body ?? "",
    topic: broadcast?.topic?.key ?? "",
    warmupCap: broadcast?.warmupCap ?? null,
  }
}

/** The fields a create or an update sends, with an empty field sent as cleared. */
export function getBroadcastWrite(values: BroadcastFormValues) {
  const parsed = broadcastFormSchema.parse(values)

  return {
    subject: parsed.subject,
    // An empty field clears the value, so an empty string must fall back too.
    // oxlint-disable-next-line typescript/prefer-nullish-coalescing
    preheader: parsed.preheader || null,
    // oxlint-disable-next-line typescript/prefer-nullish-coalescing
    topic: parsed.topic || null,
    body: parsed.body,
    warmupCap: parsed.warmupCap,
  }
}

/** The addresses a test send field holds. */
export function parseAddresses(value: string) {
  return value.split(/[\s,;]+/).filter(Boolean)
}

/** The test send's field: addresses separated by commas, spaces or new lines. */
export const testSendSchema = z.object({
  to: z
    .string()
    .trim()
    .min(1, "Enter at least one address.")
    .refine(value => parseAddresses(value).length <= 5, "Send to 5 addresses at most."),
})

/** When to send, as the schedule dialog takes it: at once, or a local date and time. */
export const scheduleSchema = z
  .object({ when: z.enum(["now", "later"]), at: z.string() })
  .refine(value => value.when === "now" || Date.parse(value.at) > Date.now(), {
    message: "Pick a time in the future.",
    path: ["at"],
  })
