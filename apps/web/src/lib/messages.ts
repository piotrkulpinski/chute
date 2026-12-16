import { keepPreviousData } from "@tanstack/react-query"
import { DAY_MS } from "@underpin/utils"
import { z } from "zod"
import { orpc } from "~/lib/api"
import type { AppInputs, AppOutputs } from "~/lib/api-contract"
import { createPagedTableSearch, getEnumListParam, getPageInput } from "~/lib/data-tables"
import { getEnumValues, isOneOf } from "~/lib/enums"
import type { ToneLabel } from "~/lib/tone"

/** One message as the log lists it. */
export type Message = AppOutputs["messages"]["list"]["data"][number]

/** One message with its bodies and events, as its page shows it. */
export type MessageDetail = AppOutputs["messages"]["get"]

export type MessageStatus = Message["status"]

export type MessageStream = Message["stream"]

type MessageEvent = MessageDetail["events"][number]

// Sending succeeds when SES accepts the message. Delivery is a separate event.
export const MESSAGE_STATUSES = {
  queued: { label: "Queued", tone: "neutral" },
  sent: { label: "Sent", tone: "success" },
  delivered: { label: "Delivered", tone: "success" },
  bounced: { label: "Bounced", tone: "danger" },
  complained: { label: "Complained", tone: "danger" },
  failed: { label: "Failed", tone: "danger" },
  skipped: { label: "Skipped", tone: "warning" },
} as const satisfies Record<MessageStatus, ToneLabel>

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

const STATUS_VALUES = getEnumValues(MESSAGE_STATUSES)
const STREAM_VALUES = getEnumValues(MESSAGE_STREAMS)
const SENT_VALUES = getEnumValues(SENT_PERIODS)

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

/**
 * The log's search params: the page and its size, the search, and the three filters, each in a
 * param of its own so a link to "bounced in the last 7 days" reads as such.
 */
export const MESSAGES_TABLE = createPagedTableSearch({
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
  status: getEnumListParam(STATUS_VALUES),
  sent: z.enum(SENT_VALUES).optional().catch(undefined),
})

type MessagesSearch = z.infer<typeof messagesSearchSchema>

/**
 * The page of messages the log's URL names. The last page stays on screen while the next loads.
 * `now` is fixed for the page's life, so the time filter names one window and the query key
 * holds still between renders.
 */
export function messagesQuery(workspace: string, search: MessagesSearch, now: number) {
  const state = MESSAGES_TABLE.read(search)
  const input: AppInputs["messages"]["list"] = {
    workspace,
    ...getPageInput(state),
    query: state.search,
    stream: search.stream,
    status: search.status,
    since: search.sent ? new Date(now - SENT_PERIODS[search.sent].ms) : undefined,
  }

  return orpc.messages.list.queryOptions({
    input,
    placeholderData: keepPreviousData,
    select: ({ data, total }) => ({ items: data, total }),
  })
}

/** One message with its bodies and events. */
export function messageQuery(workspace: string, id: string) {
  return orpc.messages.get.queryOptions({ input: { workspace, id } })
}

/** One line of a message's timeline. */
export interface TimelineEntry extends ToneLabel {
  type: "queued" | "sent" | "skipped" | "failed" | MessageEvent["type"]
  id: string
  /** SES's finer reason or the stored one, under the label. */
  detail?: string
  date: Date
}

// A transient bounce may still deliver later, so it reads as a warning, not a failure.
function getEventEntry(event: MessageEvent): Omit<TimelineEntry, "id" | "date" | "type"> {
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
    { id: "created", type: "queued", ...MESSAGE_STATUSES.queued, date: message.createdAt },
  ]

  if (message.status === "skipped" || message.status === "failed") {
    entries.push({
      id: message.status,
      type: message.status,
      ...MESSAGE_STATUSES[message.status],
      detail: message.statusReason ?? undefined,
      date: message.status === "skipped" ? message.createdAt : message.updatedAt,
    })
    return entries
  }

  if (message.sentAt) {
    entries.push({
      id: "sent",
      type: "sent",
      label: "Accepted by SES",
      tone: MESSAGE_STATUSES.sent.tone,
      date: message.sentAt,
    })
  }

  for (const event of message.events) {
    entries.push({
      id: event.id,
      type: event.type,
      ...getEventEntry(event),
      date: event.occurredAt,
    })
  }

  return entries
}
