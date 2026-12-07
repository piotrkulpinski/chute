import { createDataTableSearch } from "@underpin/ui/data-table-search"
import type { Tone } from "@underpin/ui/tone"
import { DAY_MS } from "@underpin/utils"
import { z } from "zod"
import { orpc } from "~/lib/api"
import type { AppInputs, AppOutputs } from "~/lib/api-contract"

/** One message as the log lists it. */
export type Message = AppOutputs["messages"]["list"]["data"][number]

/** One message with its bodies and events, as its page shows it. */
export type MessageDetail = AppOutputs["messages"]["get"]

export type MessageStatus = Message["status"]

export type MessageStream = Message["stream"]

type MessageEvent = MessageDetail["events"][number]

interface StatusCopy {
  label: string
  tone: Tone
}

/**
 * Each status as a badge shows it: a delivery green, a bounce, complaint or failure red, and a
 * skip amber, since it was the suppression list doing its job.
 */
export const MESSAGE_STATUSES = {
  queued: { label: "Queued", tone: "neutral" },
  sent: { label: "Sent", tone: "neutral" },
  delivered: { label: "Delivered", tone: "success" },
  bounced: { label: "Bounced", tone: "danger" },
  complained: { label: "Complained", tone: "danger" },
  failed: { label: "Failed", tone: "danger" },
  skipped: { label: "Skipped", tone: "warning" },
} as const satisfies Record<MessageStatus, StatusCopy>

export const MESSAGE_STREAMS = {
  transactional: "Transactional",
  marketing: "Marketing",
} as const satisfies Record<MessageStream, string>

/** How far back the log reaches, by the param's value. Left out, it reaches back to the start. */
const SENT_PERIODS = {
  "24h": { label: "Last 24 hours", ms: DAY_MS },
  "7d": { label: "Last 7 days", ms: 7 * DAY_MS },
  "30d": { label: "Last 30 days", ms: 30 * DAY_MS },
  "90d": { label: "Last 90 days", ms: 90 * DAY_MS },
} as const

type SentPeriod = keyof typeof SENT_PERIODS

const STATUS_VALUES = Object.keys(MESSAGE_STATUSES) as [MessageStatus, ...MessageStatus[]]
const STREAM_VALUES = Object.keys(MESSAGE_STREAMS) as [MessageStream, ...MessageStream[]]
const SENT_VALUES = Object.keys(SENT_PERIODS) as [SentPeriod, ...SentPeriod[]]

export const STATUS_OPTIONS = STATUS_VALUES.map(value => ({
  value,
  label: MESSAGE_STATUSES[value].label,
}))

export const STREAM_OPTIONS = STREAM_VALUES.map(value => ({
  value,
  label: MESSAGE_STREAMS[value],
}))

export const SENT_OPTIONS = SENT_VALUES.map(value => ({
  value,
  label: SENT_PERIODS[value].label,
}))

interface MessageFilterSearch {
  stream?: MessageStream
  status?: MessageStatus[]
  sent?: SentPeriod
}

function isOneOf<T extends string>(values: readonly T[], value: string): value is T {
  return (values as readonly string[]).includes(value)
}

/**
 * The log's search params: the page and its size, the search, and the three filters, each in a
 * param of its own so a link to "bounced in the last 7 days" reads as such.
 */
export const MESSAGES_TABLE = createDataTableSearch({
  perPage: 50,
  perPageOptions: [25, 50, 100],
  readFilters: ({ stream, status, sent }: MessageFilterSearch) => ({
    stream: stream ? [stream] : [],
    status: status ?? [],
    sent: sent ? [sent] : [],
  }),
  writeFilters: filters => {
    const stream = filters.stream?.[0]
    const sent = filters.sent?.[0]
    const statuses = filters.status?.filter(status => isOneOf(STATUS_VALUES, status)) ?? []

    return {
      stream: stream && isOneOf(STREAM_VALUES, stream) ? stream : undefined,
      status: statuses.length > 0 ? statuses : undefined,
      sent: sent && isOneOf(SENT_VALUES, sent) ? sent : undefined,
    }
  },
})

/** The route's search schema: the table's params and the filters, a stale value dropped. */
export const messagesSearchSchema = MESSAGES_TABLE.schema.extend({
  stream: z.enum(STREAM_VALUES).optional().catch(undefined),
  // One status arrives as a plain value (`?status=bounced`), several as an array.
  status: z
    .union([z.array(z.enum(STATUS_VALUES)), z.enum(STATUS_VALUES).transform(status => [status])])
    .optional()
    .catch(undefined),
  sent: z.enum(SENT_VALUES).optional().catch(undefined),
})

type MessagesSearch = z.infer<typeof messagesSearchSchema>

/** The list request for the log's URL. */
function getListMessagesInput(
  workspace: string,
  search: MessagesSearch,
  now: number,
): AppInputs["messages"]["list"] {
  const state = MESSAGES_TABLE.read(search)

  return {
    workspace,
    page: state.page ?? 1,
    perPage: state.perPage ?? 50,
    query: state.search,
    stream: search.stream,
    status: search.status,
    since: search.sent ? new Date(now - SENT_PERIODS[search.sent].ms) : undefined,
  }
}

/**
 * The page of messages the log's URL names. `now` is fixed for the page's life, so the time
 * filter names one window and the query key holds still between renders.
 */
export function messagesQuery(workspace: string, search: MessagesSearch, now: number) {
  return orpc.messages.list.queryOptions({ input: getListMessagesInput(workspace, search, now) })
}

/** One message with its bodies and events. */
export function messageQuery(workspace: string, id: string) {
  return orpc.messages.get.queryOptions({ input: { workspace, id } })
}

/** One line of a message's timeline. */
export interface TimelineEntry {
  id: string
  label: string
  tone: Tone
  /** SES's finer reason or the stored one, under the label. */
  detail?: string
  date: Date
}

// A transient bounce may still deliver later, so it reads as a warning, not a failure.
function getEventEntry(event: MessageEvent): Omit<TimelineEntry, "id" | "date"> {
  const detail = event.subType ?? undefined

  if (event.type === "delivery") return { label: "Delivered", tone: "success", detail }
  if (event.type === "complaint") return { label: "Marked as spam", tone: "danger", detail }
  if (event.type === "click") return { label: "Clicked", tone: "neutral", detail }
  if (event.bounceType === "permanent") return { label: "Hard bounce", tone: "danger", detail }
  if (event.bounceType === "transient") return { label: "Soft bounce", tone: "warning", detail }

  return { label: "Bounce", tone: "warning", detail }
}

/**
 * What happened to a message, oldest first: stored, accepted by SES, then each SES event. A
 * message that never reached SES ends on its failure or its skip, with the reason.
 */
export function getTimeline(message: MessageDetail): TimelineEntry[] {
  const entries: TimelineEntry[] = [
    { id: "created", label: "Queued", tone: "neutral", date: message.createdAt },
  ]

  if (message.status === "skipped" || message.status === "failed") {
    entries.push({
      id: message.status,
      ...MESSAGE_STATUSES[message.status],
      detail: message.statusReason ?? undefined,
      date: message.status === "skipped" ? message.createdAt : message.updatedAt,
    })
    return entries
  }

  if (message.sentAt) {
    entries.push({ id: "sent", label: "Accepted by SES", tone: "neutral", date: message.sentAt })
  }

  for (const event of message.events) {
    entries.push({ id: event.id, ...getEventEntry(event), date: event.occurredAt })
  }

  return entries
}
