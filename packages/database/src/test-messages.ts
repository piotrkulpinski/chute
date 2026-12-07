import type { BounceType, EventType, MessageStatus, Stream } from "./generated/client/enums"
import { db } from "./index"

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
  const message = await db.message.create({
    data: {
      workspaceId,
      stream,
      status,
      to,
      from: "Chute <hello@example.com>",
      subject,
      html: "<p>Hello</p>",
      createdAt,
      sentAt: ["queued", "failed", "skipped"].includes(status) ? null : createdAt,
    },
  })

  // One at a time: the id extension fills in ids on a top-level create only.
  for (const [index, event] of events.entries()) {
    await db.event.create({
      data: {
        workspaceId,
        messageId: message.id,
        type: event.type,
        stream,
        bounceType: event.bounceType,
        externalId: `${message.id}:${index}`,
        payload: {},
        occurredAt: event.occurredAt ?? createdAt,
      },
    })
  }

  return message
}
