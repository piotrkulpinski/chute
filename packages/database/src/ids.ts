import { isKeyInObject } from "@underpin/utils"
import { customAlphabet } from "nanoid"
import { Prisma } from "./generated/client/client"

type RecordData = Record<string, unknown>

// No "l", so an id read aloud or retyped from a log cannot be confused with "1".
const nanoid = customAlphabet("0123456789abcdefghijkmnopqrstuvwxyz", 21)

/**
 * The prefix each model's primary key carries, so an id names its own type wherever it
 * travels: an API response, a URL, a log line. A model missing here throws on its first
 * `create`, which is how the author of a new model learns to pick one.
 */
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
} satisfies Record<keyof typeof Prisma.ModelName, string>

/** A fresh prefixed id for a model, or undefined for a model without a prefix. */
export function generateId(model: string) {
  if (!isKeyInObject(model, PREFIXES)) return
  return `${PREFIXES[model]}_${nanoid()}`
}

function applyId(model: string, record: RecordData) {
  const id = generateId(model)
  if (!id) throw new Error(`${model} has no id prefix: add one to PREFIXES in ids.ts`)
  record.id ??= id
}

/**
 * Fills in the primary key of every row the client inserts, Better Auth's included. An id the
 * caller passes is kept. A nested `create` is invisible to a query extension, which sees only
 * the top-level model, so write a related row on its own. The models keep `@default(cuid())`
 * so `id` stays optional in the generated create types.
 */
export const customIdExtension = Prisma.defineExtension({
  name: "customId",
  query: {
    $allModels: {
      async create({ model, args, query }) {
        applyId(model, args.data as RecordData)
        return await query(args)
      },

      async createMany({ model, args, query }) {
        const records = (Array.isArray(args.data) ? args.data : [args.data]) as RecordData[]
        for (const record of records) applyId(model, record)
        return await query(args)
      },

      // Only the insert branch takes an id: an update never touches the primary key.
      async upsert({ model, args, query }) {
        applyId(model, args.create as RecordData)
        return await query(args)
      },
    },
  },
})
