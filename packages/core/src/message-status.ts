/**
 * The statuses an SES event moves a message through, earliest first. SES gives no order across
 * event types, so a delivery event can arrive after the bounce that followed it: an event only
 * moves a message forward. A complaint comes last, since a recipient who marked the email as
 * spam had received it. `failed` and `skipped` never reached SES, so no event applies to them.
 */
const EVENT_STATUS_ORDER = ["queued", "sent", "delivered", "bounced", "complained"] as const

/** A status an SES event moves a message to. */
type EventStatus = Exclude<(typeof EVENT_STATUS_ORDER)[number], "queued" | "sent">

/** The statuses an event that moves a message to `next` may replace. */
export function getStatusesBefore(next: EventStatus) {
  return EVENT_STATUS_ORDER.slice(0, EVENT_STATUS_ORDER.indexOf(next))
}
