import { formatMailbox, parseMailbox } from "@chute/core/email"
import type { Message } from "~/lib/messages"

/** A message's recipient as a person reads it, with the display name decoded. */
export function formatRecipient(message: Pick<Message, "to" | "toName">) {
  return formatMailbox(message.to, message.toName)
}

/** A `From` or `Reply-To` value as a person reads it, with the display name decoded. */
export function formatSender(value: string) {
  const mailbox = parseMailbox(value)
  return mailbox ? formatMailbox(mailbox.address, mailbox.name) : value
}
