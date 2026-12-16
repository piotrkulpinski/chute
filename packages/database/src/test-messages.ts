import type { BounceType, EventType, MessageStatus, Stream } from "./enums"
import { db, requireRow } from "./index"
import { events as eventTable, messages } from "./schema"

interface TestEvent {
  type: EventType
  bounceType?: BounceType
  occurredAt?: Date
}

interface TestMessageOptions {
  stream?: Stream
  status?: MessageStatus
  to?: string
  subject?: string
  createdAt?: Date
  events?: TestEvent[]
}

/**
 * A message in a test workspace, written straight to the table with the events it collected, so
 * a test of the log or the overview needs no send and no SES event ingest.
 */
export async function createTestMessage(
  workspaceId: string,
  {
    stream = "transactional",
    status = "delivered",
    to = "reader@example.com",
    subject = "Your receipt",
    createdAt = new Date(),
    events = [],
  }: TestMessageOptions = {},
) {
  const message = requireRow(
    await db
      .insert(messages)
      .values({
        workspaceId,
        stream,
        status,
        to,
        from: "Chute <hello@example.com>",
        subject,
        html: "<p>Hello</p>",
        createdAt,
        sentAt: ["queued", "failed", "skipped"].includes(status) ? null : createdAt,
      })
      .returning(),
  )

  if (events.length > 0) {
    await db.insert(eventTable).values(
      events.map((event, index) => ({
        workspaceId,
        messageId: message.id,
        type: event.type,
        stream,
        bounceType: event.bounceType,
        externalId: `${message.id}:${index}`,
        payload: {},
        occurredAt: event.occurredAt ?? createdAt,
      })),
    )
  }

  return message
}
