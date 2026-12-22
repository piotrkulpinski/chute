import { text } from "drizzle-orm/pg-core"
import { customAlphabet } from "nanoid"

// No "l", so an id read aloud or retyped from a log cannot be confused with "1".
const nanoid = customAlphabet("0123456789abcdefghijkmnopqrstuvwxyz", 21)

const PREFIXES = {
  Account: "acct",
  ApiKey: "key",
  Block: "blk",
  Broadcast: "bc",
  Consent: "cons",
  Contact: "ct",
  ContactProperty: "prop",
  DisposableDomain: "disp",
  Domain: "dom",
  Event: "evt",
  MailHostCheck: "mxchk",
  Message: "msg",
  RateAlert: "alert",
  Segment: "seg",
  Session: "sess",
  SesAccountSnapshot: "sesacct",
  Subscription: "sub",
  Suppression: "sup",
  SuppressionRemoval: "unsup",
  Topic: "topic",
  TwoFactor: "tfa",
  User: "user",
  Verification: "vrfy",
  Workspace: "ws",
} as const

export function generateId(model: keyof typeof PREFIXES) {
  return `${PREFIXES[model]}_${nanoid()}`
}

/** The prefix stays part of the id in URLs, logs and API responses. */
export function primaryId(model: keyof typeof PREFIXES) {
  return text("id")
    .primaryKey()
    .$defaultFn(() => generateId(model))
}
