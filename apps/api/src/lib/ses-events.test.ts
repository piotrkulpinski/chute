import { describe, expect, test } from "bun:test"
import { parseSesNotification } from "./ses-events"
import {
  buildBounceEvent,
  buildComplaintEvent,
  buildDeliveryEvent,
  buildSendEvent,
  wrapInSnsEnvelope,
} from "./test-ses-events"

const MAIL = { sesMessageId: "ses-1", messageId: "msg_1" }

function parse(body: unknown) {
  return parseSesNotification(typeof body === "string" ? body : JSON.stringify(body))
}

function parseEvent(body: unknown) {
  const notification = parse(body)
  if (notification.kind !== "event") throw new Error(`Expected an event, got ${notification.kind}`)

  return notification.event
}

describe("parseSesNotification", () => {
  test("reads a delivery with its ids, recipients and time", () => {
    const event = buildDeliveryEvent(MAIL)

    expect(parseEvent(event)).toEqual({
      type: "delivery",
      mail: {
        sesMessageId: "ses-1",
        messageId: "msg_1",
        from: "Chute <hello@example.com>",
        to: "reader@example.com",
        subject: "Reset your password",
        templateKey: "password-reset",
        sentAt: new Date("2026-12-03T10:00:00.000Z"),
      },
      externalId: "ses:ses-1:delivery:2026-12-03T10:00:02.000Z",
      recipients: ["reader@example.com"],
      occurredAt: new Date("2026-12-03T10:00:02.000Z"),
      payload: event,
    })
  })

  test("reads the same event from the SNS envelope and from raw message delivery", () => {
    const event = buildBounceEvent(MAIL, "Permanent")

    expect(parseEvent(wrapInSnsEnvelope(event))).toEqual(parseEvent(event))
  })

  test("gives a redelivered event the same external id", () => {
    const event = buildDeliveryEvent(MAIL)

    expect(parseEvent(wrapInSnsEnvelope(event)).externalId).toBe(
      parseEvent(wrapInSnsEnvelope(event)).externalId,
    )
  })

  test("reads a hard bounce with its type and the reason SES gave", () => {
    expect(parseEvent(buildBounceEvent(MAIL, "Permanent"))).toMatchObject({
      type: "bounce",
      bounceType: "permanent",
      subType: "General",
      recipients: ["reader@example.com"],
      statusReason: "SES reported a permanent bounce (General): smtp; 550 5.1.1 user unknown",
    })
  })

  test("reads a soft bounce as transient", () => {
    expect(parseEvent(buildBounceEvent(MAIL, "Transient"))).toMatchObject({
      type: "bounce",
      bounceType: "transient",
      subType: "MailboxFull",
    })
  })

  test("reads a complaint with its feedback type", () => {
    expect(parseEvent(buildComplaintEvent(MAIL))).toMatchObject({
      type: "complaint",
      subType: "abuse",
      recipients: ["reader@example.com"],
      statusReason: "The recipient reported the email as spam (abuse).",
    })
  })

  test("reads an identity notification, which names its type `notificationType`", () => {
    const { eventType, ...rest } = buildDeliveryEvent({ sesMessageId: "ses-1" })

    expect(parseEvent({ notificationType: eventType, ...rest })).toMatchObject({
      type: "delivery",
      mail: { sesMessageId: "ses-1", messageId: undefined },
    })
  })

  test("reads a send as the email it announces", () => {
    expect(parse(wrapInSnsEnvelope(buildSendEvent(MAIL)))).toEqual({
      kind: "send",
      mail: {
        sesMessageId: "ses-1",
        messageId: "msg_1",
        from: "Chute <hello@example.com>",
        to: "reader@example.com",
        subject: "Reset your password",
        templateKey: "password-reset",
        sentAt: new Date("2026-12-03T10:00:00.000Z"),
      },
    })
  })

  test("keeps a recipient's encoded display name byte for byte", () => {
    const to = "=?UTF-8?B?6JKL5bCP5piO?= <Reader@Example.com>"

    expect(parse(buildSendEvent({ ...MAIL, to }))).toMatchObject({ kind: "send", mail: { to } })
  })

  test("ignores other SES event types", () => {
    const open = { ...buildDeliveryEvent(MAIL), eventType: "Open" }

    expect(parse(open)).toEqual({ kind: "ignored", reason: "SES Open event" })
  })

  test("reads SNS's own messages as notices, with the link that confirms a subscription", () => {
    expect(parse(wrapInSnsEnvelope({}, "SubscriptionConfirmation"))).toEqual({
      kind: "sns-notice",
      type: "SubscriptionConfirmation",
      topicArn: "arn:aws:sns:eu-central-1:123456789012:chute-events",
      subscribeUrl: "https://sns.eu-central-1.amazonaws.com/?Action=ConfirmSubscription",
    })
    expect(parse(wrapInSnsEnvelope({}, "UnsubscribeConfirmation"))).toMatchObject({
      kind: "sns-notice",
      type: "UnsubscribeConfirmation",
    })
  })

  test("calls a body that holds no SES event malformed", () => {
    expect(parse("not json").kind).toBe("malformed")
    expect(parse({ hello: "world" }).kind).toBe("malformed")
    expect(parse(wrapInSnsEnvelope("not an object")).kind).toBe("malformed")
    expect(parse({ eventType: "Bounce", mail: { messageId: "ses-1" } }).kind).toBe("malformed")
  })
})
