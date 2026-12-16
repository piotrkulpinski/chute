import {
  type ContactProperties,
  type ContactPropertyDefinition,
  type ContactPropertyIssue,
  mergeContactProperties,
  type ResolvedContactPropertyCondition,
  validateContactProperties,
} from "@chute/core/contact-properties"
import { normalizeEmail } from "@chute/core/email"
import { getPagination } from "@underpin/utils"
import { listContactProperties } from "./contact-properties"
import { isUniqueViolation } from "./errors"
import { Prisma } from "./generated/client/client"
import type { ContactStatus, SuppressionReason } from "./generated/client/enums"
import { db, type Transaction } from "./index"
import type { PageOptions } from "./pagination"
import { escapeLikePattern } from "./search"
import { findSuppression } from "./suppression-checks"

/** The queries for contacts. Every write checks `properties` against the workspace's schema. */

/** What a write sets on a contact. A field left out stays as it is, and a null clears it. */
export interface ContactInput {
  email: string
  firstName?: string | null
  lastName?: string | null
  /** A value sets the property, null removes it, and a property left out stays as it is. */
  properties?: Record<string, unknown>
  /** Where the contact came from. Stored only when the contact is created. */
  source?: string
}

interface ContactKey {
  workspaceId: string
  /** The contact's id (`ct_…`) or its email address. */
  contact: string
}

/** A write refused for its properties. */
interface RefusedWrite {
  issues: ContactPropertyIssue[]
}

/** What one write did: created or merged the contact, found it already there, or refused it. */
type WriteResult = { contact: Contact; isNew: boolean } | { exists: true } | RefusedWrite

export const CONTACT_SELECT = {
  id: true,
  email: true,
  firstName: true,
  lastName: true,
  status: true,
  properties: true,
  source: true,
  lastClickedAt: true,
  createdAt: true,
  updatedAt: true,
  workspaceId: true,
} as const

export type StoredContact = Prisma.ContactGetPayload<{ select: typeof CONTACT_SELECT }>

/**
 * A stored `properties` value as a plain object of values. The column only ever holds what the
 * schema checked, so anything else, such as a hand-edited row, reads as no properties.
 */
function readProperties(value: unknown): ContactProperties {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {}

  return Object.fromEntries(
    Object.entries(value).filter((entry): entry is [string, string | number | boolean] =>
      ["string", "number", "boolean"].includes(typeof entry[1]),
    ),
  )
}

export function toContact(contact: StoredContact) {
  return { ...contact, properties: readProperties(contact.properties) }
}

/** A contact as every query answers it, with its properties as a plain object. */
export type Contact = ReturnType<typeof toContact>

function getContactWhere({ workspaceId, contact }: ContactKey): Prisma.ContactWhereInput {
  return contact.includes("@")
    ? { workspaceId, email: normalizeEmail(contact) }
    : { workspaceId, id: contact }
}

/** A contact of the workspace by id or address, or undefined. */
export async function findContact(key: ContactKey) {
  const contact = await db.contact.findFirst({
    where: getContactWhere(key),
    select: CONTACT_SELECT,
  })
  return contact ? toContact(contact) : undefined
}

/** The workspace's contacts for these addresses, in the order asked. Unknown addresses are left out. */
export async function getContactsByEmails(workspaceId: string, emails: readonly string[]) {
  const normalized = [...new Set(emails.map(normalizeEmail))]
  const contacts = await db.contact.findMany({
    where: { workspaceId, email: { in: normalized } },
    select: CONTACT_SELECT,
  })
  const byEmail = new Map(contacts.map(contact => [contact.email, toContact(contact)]))

  return normalized.flatMap(email => byEmail.get(email) ?? [])
}

function isSameProperties(a: ContactProperties, b: ContactProperties) {
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every(key => a[key] === b[key])
}

/** Whether a merge changed nothing, so an upsert that repeats the stored values writes nothing. */
function isSameContact(
  current: StoredContact,
  next: { firstName: string | null; lastName: string | null; properties: ContactProperties },
) {
  return (
    current.firstName === next.firstName &&
    current.lastName === next.lastName &&
    isSameProperties(readProperties(current.properties), next.properties)
  )
}

/** The status a contact starts in at an address a bounce or a complaint suppressed. */
const SUPPRESSED_STATUSES: Partial<Record<SuppressionReason, ContactStatus>> = {
  bounce: "bounced",
  complaint: "complained",
}

/**
 * The status a new contact at the address starts in. An address suppressed by a complaint starts
 * `complained`, so no topic counts it, even when the complaint arrived before the contact did. An
 * address with an account-wide bounce starts `bounced`. Runs inside the caller's transaction when
 * it passes one.
 */
export async function getNewContactStatus(
  workspaceId: string,
  email: string,
  client: Transaction = db,
): Promise<ContactStatus> {
  const suppression = await findSuppression(workspaceId, email, client)
  if (!suppression) return "active"

  return SUPPRESSED_STATUSES[suppression.reason] ?? "active"
}

/**
 * Locks the workspace's contact at the address for the rest of the caller's transaction, and
 * answers its id, or undefined when the address has no contact. Expects a normalized address.
 */
export async function lockContactByEmail(
  transaction: Transaction,
  workspaceId: string,
  email: string,
) {
  const [contact] = await transaction.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "Contact" WHERE "workspaceId" = ${workspaceId} AND "email" = ${email} FOR UPDATE`
  return contact?.id
}

/**
 * Creates the contact, or applies the input to the stored one, inside a transaction that holds
 * the row, so two writes to one contact merge their properties one after the other.
 */
async function writeContact(
  transaction: Transaction,
  workspaceId: string,
  input: ContactInput,
  patch: Record<string, string | number | boolean | null>,
  allowUpdate: boolean,
): Promise<WriteResult> {
  const email = normalizeEmail(input.email)

  await lockContactByEmail(transaction, workspaceId, email)
  const current = await transaction.contact.findUnique({
    where: { workspaceId_email: { workspaceId, email } },
    select: CONTACT_SELECT,
  })

  if (!current) {
    const created = await transaction.contact.create({
      data: {
        workspaceId,
        email,
        firstName: input.firstName ?? null,
        lastName: input.lastName ?? null,
        properties: mergeContactProperties({}, patch),
        source: input.source,
        status: await getNewContactStatus(workspaceId, email, transaction),
      },
      select: CONTACT_SELECT,
    })
    return { contact: toContact(created), isNew: true }
  }

  if (!allowUpdate) return { exists: true }

  const next = {
    firstName: input.firstName === undefined ? current.firstName : input.firstName,
    lastName: input.lastName === undefined ? current.lastName : input.lastName,
    properties: mergeContactProperties(readProperties(current.properties), patch),
  }
  if (isSameContact(current, next)) return { contact: toContact(current), isNew: false }

  const updated = await transaction.contact.update({
    where: { id: current.id },
    data: next,
    select: CONTACT_SELECT,
  })
  return { contact: toContact(updated), isNew: false }
}

/**
 * Runs one write. Two creates of one new address can race past the row lock, since there is no
 * row to hold yet: the loser hits the unique index and runs again, finding the winner's row.
 */
async function runWrite(
  workspaceId: string,
  input: ContactInput,
  definitions: readonly ContactPropertyDefinition[],
  allowUpdate: boolean,
): Promise<WriteResult> {
  const { properties: patch, issues } = validateContactProperties(
    definitions,
    input.properties ?? {},
  )
  if (issues.length > 0) return { issues }

  function attempt() {
    return db.$transaction(transaction =>
      writeContact(transaction, workspaceId, input, patch, allowUpdate),
    )
  }

  try {
    return await attempt()
  } catch (error) {
    if (!isUniqueViolation(error)) throw error
    return await attempt()
  }
}

/**
 * Creates a contact. Answers `exists` when the workspace has one with the address, and the
 * issues when a property breaks the schema.
 */
export async function createContact(workspaceId: string, input: ContactInput) {
  return await runWrite(workspaceId, input, await listContactProperties(workspaceId), false)
}

/**
 * Creates the contact for the address, or updates the stored one: a field the input leaves out
 * stays, a null clears it, and the properties merge. Repeating an upsert changes nothing, not
 * even `updatedAt`. The status never changes here: consent and suppressions own it. A new contact
 * at a suppressed address starts in the status its suppression gives.
 */
export async function upsertContact(
  workspaceId: string,
  input: ContactInput,
): Promise<{ contact: Contact; isNew: boolean } | RefusedWrite> {
  const result = await runWrite(workspaceId, input, await listContactProperties(workspaceId), true)
  if ("exists" in result) throw new Error("An upsert never refuses an existing contact")

  return result
}

/** One input a bulk write refused, by its place in the request. */
export interface RejectedContact {
  index: number
  email: string
  errors: string[]
}

/**
 * Upserts each input in order, as `upsertContact` does, against one read of the schema. An input
 * whose properties break the schema is reported by its index and the rest still write. An
 * address given twice is written twice, so the later input wins.
 */
export async function upsertContacts(workspaceId: string, inputs: readonly ContactInput[]) {
  const definitions = await listContactProperties(workspaceId)
  const contacts: Contact[] = []
  const rejected: RejectedContact[] = []
  let created = 0

  for (const [index, input] of inputs.entries()) {
    const result = await runWrite(workspaceId, input, definitions, true)

    if ("issues" in result) {
      rejected.push({
        index,
        email: normalizeEmail(input.email),
        errors: result.issues.map(issue => issue.message),
      })
    } else if ("contact" in result) {
      contacts.push(result.contact)
      if (result.isNew) created++
    }
  }

  return { contacts, created, updated: contacts.length - created, rejected }
}

/** Deletes a contact of the workspace. Its messages stay, unlinked. Undefined when it is gone. */
export async function deleteContact(key: ContactKey) {
  const contact = await findContact(key)
  if (!contact) return

  const { count } = await db.contact.deleteMany({ where: { id: contact.id } })
  return count > 0 ? contact : undefined
}

export async function listContactSources(workspaceId: string) {
  const rows = await db.$queryRaw<{ source: string }[]>`
    SELECT DISTINCT "source" FROM "Contact"
    WHERE "workspaceId" = ${workspaceId} AND "source" IS NOT NULL
    ORDER BY "source"`

  return rows.map(row => row.source)
}

interface ContactFilter {
  workspaceId: string
  /** Part of the address or the name. */
  query?: string
  statuses?: ContactStatus[]
  sources?: string[]
  /** Checked against the schema already, by `resolveContactPropertyConditions`. */
  conditions?: ResolvedContactPropertyCondition[]
}

const COMPARISON_SQL = {
  gt: Prisma.sql`>`,
  gte: Prisma.sql`>=`,
  lt: Prisma.sql`<`,
  lte: Prisma.sql`<=`,
} as const

/**
 * One property condition as SQL. Each reads the value only when it has the property's JSON type,
 * so a comparison never casts a value it cannot. `neq` matches a contact without the property
 * too: "plan is not pro" includes a contact who has no plan. A condition on a whole day compares
 * with the day's start and end.
 */
export function getPropertyConditionSql({
  property,
  type,
  operator,
  value,
  until,
}: ResolvedContactPropertyCondition) {
  const json = Prisma.sql`"properties" -> ${property}`
  const text = Prisma.sql`"properties" ->> ${property}`

  if (until !== undefined && (operator === "eq" || operator === "neq")) {
    const isOnDay = Prisma.sql`(jsonb_typeof(${json}) = 'string' AND ${text} >= ${String(value)} AND ${text} < ${until})`
    return operator === "eq" ? isOnDay : Prisma.sql`NOT COALESCE(${isOnDay}, false)`
  }

  switch (operator) {
    case "exists":
      return Prisma.sql`jsonb_exists("properties", ${property})`
    case "notExists":
      return Prisma.sql`NOT jsonb_exists("properties", ${property})`
    case "eq":
      return Prisma.sql`${json} = ${JSON.stringify(value)}::jsonb`
    case "neq":
      return Prisma.sql`${json} IS DISTINCT FROM ${JSON.stringify(value)}::jsonb`
    case "contains":
      return Prisma.sql`(jsonb_typeof(${json}) = 'string' AND ${text} ILIKE ${`%${escapeLikePattern(String(value))}%`})`
    case "gt":
    case "gte":
    case "lt":
    case "lte": {
      const comparison = COMPARISON_SQL[operator]
      if (type === "number") {
        return Prisma.sql`(jsonb_typeof(${json}) = 'number' AND (${text})::numeric ${comparison} ${Number(value)})`
      }
      // A date is stored as a full ISO string in UTC, so text order is time order.
      return Prisma.sql`(jsonb_typeof(${json}) = 'string' AND ${text} ${comparison} ${String(value)})`
    }
  }
}

function getFilterSql({ workspaceId, query, statuses, sources, conditions }: ContactFilter) {
  const clauses = [Prisma.sql`"workspaceId" = ${workspaceId}`]

  const term = query?.trim()
  if (term) {
    const pattern = `%${escapeLikePattern(term.toLowerCase())}%`
    clauses.push(
      Prisma.sql`("email" LIKE ${pattern} OR "firstName" ILIKE ${pattern} OR "lastName" ILIKE ${pattern} OR "id" = ${term})`,
    )
  }

  if (statuses && statuses.length > 0) {
    clauses.push(Prisma.sql`"status"::text = ANY(${statuses})`)
  }

  if (sources && sources.length > 0) {
    clauses.push(Prisma.sql`"source" = ANY(${sources})`)
  }

  for (const condition of conditions ?? []) clauses.push(getPropertyConditionSql(condition))

  return Prisma.join(clauses, " AND ")
}

/** The columns of `CONTACT_SELECT`, for the raw queries the filters need. */
const CONTACT_COLUMNS = Prisma.sql`"id", "email", "firstName", "lastName", "status", "properties", "source", "lastClickedAt", "createdAt", "updatedAt", "workspaceId"`

/** How many contacts match a filter. */
export async function countContacts(filter: ContactFilter) {
  const [row] = await db.$queryRaw<{ count: bigint }[]>`
    SELECT count(*) AS count FROM "Contact" WHERE ${getFilterSql(filter)}`

  return Number(row?.count ?? 0)
}

interface ListContactsOptions extends ContactFilter, PageOptions {}

/**
 * The workspace's contacts, newest first, one page at a time, with how many match across every
 * page. Raw SQL lets property filters check for a missing value or compare a date.
 */
export async function listContacts({ page, perPage, ...filter }: ListContactsOptions) {
  const { skip, take } = getPagination({ page, perPage })
  const [rows, total] = await Promise.all([
    db.$queryRaw<StoredContact[]>`
      SELECT ${CONTACT_COLUMNS} FROM "Contact" WHERE ${getFilterSql(filter)}
      ORDER BY "createdAt" DESC, "id" DESC
      LIMIT ${take} OFFSET ${skip}`,
    countContacts(filter),
  ])

  return { data: rows.map(toContact), total }
}

/** Every contact a filter matches, oldest first, for an export. */
export async function listAllContacts(filter: ContactFilter) {
  const rows = await db.$queryRaw<StoredContact[]>`
    SELECT ${CONTACT_COLUMNS} FROM "Contact" WHERE ${getFilterSql(filter)}
    ORDER BY "createdAt" ASC, "id" ASC`

  return rows.map(toContact)
}
