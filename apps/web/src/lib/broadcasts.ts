import {
  BROADCAST_BODY_MAX_LENGTH,
  BROADCAST_PREHEADER_MAX_LENGTH,
  BROADCAST_SUBJECT_MAX_LENGTH,
  type BroadcastStatus,
  getBroadcastBodyIssues,
} from "@chute/core/broadcasts"
import type { QueryClient } from "@tanstack/react-query"
import { createDataTableSearch } from "@underpin/ui/data-table-search"
import type { Tone } from "@underpin/ui/tone"
import { formatDateTime } from "@underpin/utils"
import { z } from "zod"
import { orpc } from "~/lib/api"
import type { AppInputs, AppOutputs } from "~/lib/api-contract"

/** One broadcast as the list shows it, without its body. */
export type BroadcastSummary = AppOutputs["broadcasts"]["list"]["data"][number]

/** One broadcast with its body, its reach and what stops it from sending. */
export type Broadcast = AppOutputs["broadcasts"]["get"]

interface StatusCopy {
  label: string
  tone: Tone
}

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
} as const satisfies Record<BroadcastStatus, StatusCopy>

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

/** The list's views, each a set of statuses. `all` names none. */
const BROADCAST_VIEWS = {
  all: { label: "All", statuses: [] },
  drafts: { label: "Drafts", statuses: ["draft"] },
  approval: { label: "Awaiting approval", statuses: ["awaiting_approval"] },
  upcoming: { label: "Upcoming", statuses: ["approved", "scheduled", "sending", "paused"] },
  sent: { label: "Sent", statuses: ["sent"] },
  cancelled: { label: "Cancelled", statuses: ["cancelled"] },
} as const satisfies Record<string, { label: string; statuses: BroadcastStatus[] }>

export type BroadcastView = keyof typeof BROADCAST_VIEWS

const VIEW_VALUES = Object.keys(BROADCAST_VIEWS) as [BroadcastView, ...BroadcastView[]]

export const VIEW_OPTIONS = VIEW_VALUES.map(value => ({
  value,
  label: BROADCAST_VIEWS[value].label,
}))

/** The list's search params: the page and its size, and the view. */
export const BROADCASTS_TABLE = createDataTableSearch({
  perPage: 50,
  perPageOptions: [25, 50, 100],
})

export const broadcastsSearchSchema = BROADCASTS_TABLE.schema.extend({
  view: z.enum(VIEW_VALUES).optional().catch(undefined),
})

type BroadcastsSearch = z.infer<typeof broadcastsSearchSchema>

function getListBroadcastsInput(
  workspace: string,
  search: BroadcastsSearch,
): AppInputs["broadcasts"]["list"] {
  const state = BROADCASTS_TABLE.read(search)
  const statuses = BROADCAST_VIEWS[search.view ?? "all"].statuses

  return {
    workspace,
    page: state.page ?? 1,
    perPage: state.perPage ?? 50,
    status: statuses.length > 0 ? [...statuses] : undefined,
  }
}

/** The page of broadcasts the list's URL names. */
export function broadcastsQuery(workspace: string, search: BroadcastsSearch) {
  return orpc.broadcasts.list.queryOptions({ input: getListBroadcastsInput(workspace, search) })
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
