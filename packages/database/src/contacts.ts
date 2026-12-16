import {
  type ContactProperties,
  type ContactPropertiesPatch,
  type ContactPropertyDefinition,
  type ContactPropertyIssue,
  mergeContactProperties,
  type ResolvedContactPropertyCondition,
  validateContactProperties,
} from "@chute/core/contact-properties"
import { normalizeEmail } from "@chute/core/email"
import { getPagination, uniq } from "@underpin/utils"
import { and, desc, eq, ilike, inArray, isNotNull, like, or, sql } from "drizzle-orm"
import { listContactProperties } from "./contact-properties"
import type { ContactStatus, SuppressionReason } from "./enums"
import { isUniqueViolation } from "./errors"
import { db, requireRow, type DatabaseClient, type Transaction } from "./index"
import type { PageOptions } from "./pagination"
import { contacts } from "./schema"
import { escapeLikePattern, COMPARISON_SQL, matchesAnyText } from "./search"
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

interface RefusedWrite {
  issues: ContactPropertyIssue[]
}

type WriteResult = { contact: Contact; isNew: boolean } | { exists: true } | RefusedWrite

export type StoredContact = typeof contacts.$inferSelect

/** A contact as every query answers it, with its properties as a plain object. */
export type Contact = ReturnType<typeof toContact>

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

function getContactLookup(contact: string) {
  return contact.includes("@")
    ? { field: "email" as const, value: normalizeEmail(contact) }
    : { field: "id" as const, value: contact }
}

function prepareContactLookup(field: "email" | "id") {
  return db
    .select()
    .from(contacts)
    .where(
      and(
        eq(contacts.workspaceId, sql.placeholder("workspaceId")),
        eq(contacts[field], sql.placeholder("value")),
      ),
    )
    .prepare(`contact_by_${field}`)
}

const CONTACT_LOOKUPS = {
  email: prepareContactLookup("email"),
  id: prepareContactLookup("id"),
}

export async function findContact({ workspaceId, contact }: ContactKey) {
  const { field, value } = getContactLookup(contact)
  const [row] = await CONTACT_LOOKUPS[field].execute({ workspaceId, value })
  return row ? toContact(row) : undefined
}

/** The workspace's contacts for these addresses, in the order asked. Unknown addresses are left out. */
export async function getContactsByEmails(workspaceId: string, emails: readonly string[]) {
  const normalized = uniq(emails.map(normalizeEmail))
  const rows = await db
    .select()
    .from(contacts)
    .where(and(eq(contacts.workspaceId, workspaceId), matchesAnyText(contacts.email, normalized)))
  const byEmail = new Map(rows.map(contact => [contact.email, toContact(contact)]))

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
  client: DatabaseClient = db,
): Promise<ContactStatus> {
  const suppression = await findSuppression(workspaceId, email, client)
  if (!suppression) return "active"

  return SUPPRESSED_STATUSES[suppression.reason] ?? "active"
}

/**
 * Locks the workspace's contact at the address for the rest of the caller's transaction, and
 * answers its row, or undefined when the address has no contact. Expects a normalized address.
 */
export async function lockContactByEmail(
  transaction: Transaction,
  workspaceId: string,
  email: string,
) {
  const [contact] = await transaction
    .select()
    .from(contacts)
    .where(and(eq(contacts.workspaceId, workspaceId), eq(contacts.email, email)))
    .for("update")
  return contact
}

/** The fields of a contact a request creates, from the input and its checked properties. */
export function getNewContactData(
  workspaceId: string,
  email: string,
  input: ContactInput,
  properties: ContactPropertiesPatch,
) {
  return {
    workspaceId,
    email,
    firstName: input.firstName ?? null,
    lastName: input.lastName ?? null,
    properties: mergeContactProperties({}, properties),
    source: input.source,
  }
}

/**
 * Creates the contact, or applies the input to the stored one, inside a transaction that holds
 * the row, so two writes to one contact merge their properties one after the other.
 */
async function writeContact(
  transaction: Transaction,
  workspaceId: string,
  input: ContactInput,
  patch: ContactPropertiesPatch,
  allowUpdate: boolean,
): Promise<WriteResult> {
  const email = normalizeEmail(input.email)

  const current = await lockContactByEmail(transaction, workspaceId, email)

  if (!current) {
    const created = requireRow(
      await transaction
        .insert(contacts)
        .values({
          ...getNewContactData(workspaceId, email, input, patch),
          status: await getNewContactStatus(workspaceId, email, transaction),
        })
        .returning(),
    )
    return { contact: toContact(created), isNew: true }
  }

  if (!allowUpdate) return { exists: true }

  const next = {
    firstName: input.firstName === undefined ? current.firstName : input.firstName,
    lastName: input.lastName === undefined ? current.lastName : input.lastName,
    properties: mergeContactProperties(readProperties(current.properties), patch),
  }
  if (isSameContact(current, next)) return { contact: toContact(current), isNew: false }

  const updated = requireRow(
    await transaction.update(contacts).set(next).where(eq(contacts.id, current.id)).returning(),
  )
  return { contact: toContact(updated), isNew: false }
}

/**
 * Runs one write. Two creates of one new address can race past the row lock, since there is no
 * row to hold yet: the loser hits the unique index and runs again, finding the winner's row.
 */
export async function runContactWrite<Result>(
  write: (transaction: Transaction) => Promise<Result>,
) {
  try {
    return await db.transaction(write)
  } catch (error) {
    if (!isUniqueViolation(error)) throw error
    return await db.transaction(write)
  }
}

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

  return await runContactWrite(transaction =>
    writeContact(transaction, workspaceId, input, patch, allowUpdate),
  )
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
  const { field, value } = getContactLookup(key.contact)
  const [contact] = await db
    .delete(contacts)
    .where(and(eq(contacts.workspaceId, key.workspaceId), eq(contacts[field], value)))
    .returning()
  return contact ? toContact(contact) : undefined
}

export async function listContactSources(workspaceId: string) {
  const rows = await db
    .selectDistinct({ source: contacts.source })
    .from(contacts)
    .where(and(eq(contacts.workspaceId, workspaceId), isNotNull(contacts.source)))
    .orderBy(contacts.source)
  return rows.flatMap(row => row.source ?? [])
}

interface ContactFilter {
  workspaceId: string
  /** Part of the address or the name. */
  query?: string
  sources?: string[]
  statuses?: ContactStatus[]
  /** Checked against the schema already, by `resolveContactPropertyConditions`. */
  conditions?: ResolvedContactPropertyCondition[]
}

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
  const json = sql`${contacts.properties} -> ${property}`
  const text = sql`${contacts.properties} ->> ${property}`

  if (until !== undefined && (operator === "eq" || operator === "neq")) {
    const isOnDay = sql`(jsonb_typeof(${json}) = 'string' AND ${text} >= ${String(value)} AND ${text} < ${until})`
    return operator === "eq" ? isOnDay : sql`NOT COALESCE(${isOnDay}, false)`
  }

  switch (operator) {
    case "exists":
      return sql`jsonb_exists(${contacts.properties}, ${property})`
    case "notExists":
      return sql`NOT jsonb_exists(${contacts.properties}, ${property})`
    case "eq":
      return sql`${json} = ${JSON.stringify(value)}::jsonb`
    case "neq":
      return sql`${json} IS DISTINCT FROM ${JSON.stringify(value)}::jsonb`
    case "contains":
      return sql`(jsonb_typeof(${json}) = 'string' AND ${text} ILIKE ${`%${escapeLikePattern(String(value))}%`})`
    case "gt":
    case "gte":
    case "lt":
    case "lte": {
      const comparison = COMPARISON_SQL[operator]
      if (type === "number") {
        return sql`(jsonb_typeof(${json}) = 'number' AND (${text})::numeric ${comparison} ${Number(value)})`
      }
      // A date is stored as a full ISO string in UTC, so text order is time order.
      return sql`(jsonb_typeof(${json}) = 'string' AND ${text} ${comparison} ${String(value)})`
    }
  }
}

function buildSearchSql(query?: string) {
  const term = query?.trim()
  if (!term) return

  const pattern = `%${escapeLikePattern(term.toLowerCase())}%`
  return or(
    like(contacts.email, pattern),
    ilike(contacts.firstName, pattern),
    ilike(contacts.lastName, pattern),
    eq(contacts.id, term),
  )
}

function buildFilterSql({ workspaceId, query, statuses, sources, conditions }: ContactFilter) {
  return and(
    eq(contacts.workspaceId, workspaceId),
    buildSearchSql(query),
    statuses?.length ? inArray(contacts.status, statuses) : undefined,
    sources?.length ? inArray(contacts.source, sources) : undefined,
    ...(conditions ?? []).map(getPropertyConditionSql),
  )
}

export async function countContacts(filter: ContactFilter) {
  return await db.$count(contacts, buildFilterSql(filter))
}

interface ListContactsOptions extends ContactFilter, PageOptions {}

/**
 * The workspace's contacts, newest first, one page at a time, with how many match across every
 * page. Filters by part of the address or name, by status and by property conditions.
 */
export async function listContacts({ page, perPage, ...filter }: ListContactsOptions) {
  const { skip, take } = getPagination({ page, perPage })
  const [rows, total] = await Promise.all([
    db
      .select()
      .from(contacts)
      .where(buildFilterSql(filter))
      .orderBy(desc(contacts.createdAt), desc(contacts.id))
      .limit(take)
      .offset(skip),
    countContacts(filter),
  ])

  return { data: rows.map(toContact), total }
}

/** Every contact a filter matches, oldest first, for an export. */
export async function listAllContacts(filter: ContactFilter) {
  const rows = await db
    .select()
    .from(contacts)
    .where(buildFilterSql(filter))
    .orderBy(contacts.createdAt, contacts.id)

  return rows.map(toContact)
}
