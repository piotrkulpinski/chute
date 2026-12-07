import {
  CONTACT_FIELD_COLUMNS,
  CONTACT_FIELD_HEADERS,
  type ContactProperties,
  type ContactPropertiesPatch,
  type ContactPropertyDefinition,
  parseContactPropertyValue,
  squashColumnName,
} from "./contact-properties"
import { formatCsv, formatCsvText, parseCsvText } from "./csv"
import { isEmailAddress, normalizeEmail } from "./email"

/** The limits of the contact writes, and how a CSV import maps its columns to contacts. */

/** The most contacts one bulk upsert takes. */
export const MAX_BULK_CONTACTS = 100

/** The most contacts one search by addresses takes. */
export const MAX_CONTACT_SEARCH_EMAILS = 100

/** The most data rows one CSV import takes, the header aside. */
export const MAX_IMPORT_ROWS = 10_000

/** The largest CSV file one import reads. */
export const MAX_IMPORT_CSV_BYTES = 5 * 1024 * 1024

/**
 * The largest request body an import reads. The CSV travels inside a JSON string, which escapes
 * its quotes and line breaks, so the body may be up to twice the file.
 */
export const MAX_IMPORT_BODY_BYTES = 2 * MAX_IMPORT_CSV_BYTES

/** The most contacts one CSV export holds. A larger list is exported in parts, by filter. */
export const MAX_EXPORT_CONTACTS = 50_000
/** The longest first or last name. */
export const CONTACT_NAME_MAX_LENGTH = 200

/** The longest `source`, such as `newsletter-form`. */
export const CONTACT_SOURCE_MAX_LENGTH = 100

/** The contact fields a CSV column maps to besides the properties. */
export const CONTACT_IMPORT_FIELDS = ["email", "firstName", "lastName"] as const

/**
 * The fields a copy of a list from another tool also reads: the address's state there, and when
 * it signed up, which the consent record keeps.
 */
export const CONTACT_COPY_FIELDS = [...CONTACT_IMPORT_FIELDS, "status", "subscribedAt"] as const

/** A field a CSV column maps to, in an import or a copy. */
type ImportField = (typeof CONTACT_COPY_FIELDS)[number]

/**
 * The states a copied address can have in the tool it comes from, weakest first. When a list
 * names an address twice, the later state in this order wins.
 */
const COPY_STATUSES = ["subscribed", "unsubscribed", "bounced", "complained"] as const

type CopyStatus = (typeof COPY_STATUSES)[number]

/** The squashed headers a copy reads as its own fields when the caller sends no mapping. */
const COPY_FIELD_HEADERS: Partial<Record<string, ImportField>> = {
  status: "status",
  subscribedat: "subscribedAt",
}

/** The prefix of a column mapped to a property: `properties.plan`. */
export const PROPERTY_TARGET_PREFIX = "properties."

/** What a CSV column maps to: a contact field, `properties.<name>`, or `skip`. */
export type ContactImportMapping = Record<string, string>

/** One row of an import, ready to upsert. */
export interface ImportedContact {
  /** The row's number in the file, the header being row 1. */
  row: number
  email: string
  firstName?: string
  lastName?: string
  properties: ContactPropertiesPatch
  /** The address's state in the tool a copy comes from. Read only by a copy. */
  status?: CopyStatus
  /** When the address signed up there. Read only by a copy. */
  subscribedAt?: Date
}

/** A row the import refused, with every reason. */
export interface ImportRejection {
  row: number
  email?: string
  errors: string[]
}

/**
 * The mapping an import uses when the caller sends none: a column named like a contact field
 * (`email`, `first_name`, `Last name`) or like a property's name maps to it, and every other
 * column is skipped.
 */
export function getDefaultImportMapping(
  headers: readonly string[],
  definitions: readonly ContactPropertyDefinition[],
  fields: readonly ImportField[] = CONTACT_IMPORT_FIELDS,
): ContactImportMapping {
  const mapping: ContactImportMapping = {}

  for (const header of headers) {
    const squashed = squashColumnName(header)
    const copyField = COPY_FIELD_HEADERS[squashed]
    const field =
      CONTACT_FIELD_HEADERS[squashed] ??
      (copyField && fields.includes(copyField) ? copyField : undefined)
    const property = definitions.find(definition => squashColumnName(definition.name) === squashed)

    if (field) mapping[header] = field
    else if (property) mapping[header] = `${PROPERTY_TARGET_PREFIX}${property.name}`
    else mapping[header] = "skip"
  }

  return mapping
}

/**
 * A header two columns share, or undefined. A mapping names columns by header, so a file with
 * two columns of one name cannot say which one it means.
 */
export function findDuplicateHeader(headers: readonly string[]) {
  return headers.find((header, index) => headers.indexOf(header) !== index)
}

/** Whether a mapping target names one of the fields, a known property or `skip`. */
function isKnownTarget(
  target: string,
  definitions: readonly ContactPropertyDefinition[],
  fields: readonly ImportField[],
) {
  if (target === "skip") return true
  if ((fields as readonly string[]).includes(target)) return true
  if (!target.startsWith(PROPERTY_TARGET_PREFIX)) return false

  const name = target.slice(PROPERTY_TARGET_PREFIX.length)
  return definitions.some(definition => definition.name === name)
}

/**
 * Why a mapping cannot run, or undefined when it can. Every mapped column must exist in the
 * header, every target must be known, one column must map to `email`, and no field may take two
 * columns.
 */
function findMappingIssue(
  headers: readonly string[],
  mapping: ContactImportMapping,
  definitions: readonly ContactPropertyDefinition[],
  fields: readonly ImportField[],
) {
  const targets = new Set<string>()

  for (const [column, target] of Object.entries(mapping)) {
    if (!headers.includes(column)) return `The CSV has no column "${column}".`
    if (!isKnownTarget(target, definitions, fields)) {
      return `Column "${column}" maps to "${target}", which is no contact field or property.`
    }
    if (target === "skip") continue
    if (targets.has(target)) return `Two columns map to "${target}". Map each field once.`
    targets.add(target)
  }

  if (!targets.has("email")) return "Map one column to email."
  return
}

/** One data row read through the mapping, or why it was refused. */
function readRow(
  cells: readonly string[],
  row: number,
  columns: readonly { index: number; target: string }[],
  definitions: readonly ContactPropertyDefinition[],
): ImportedContact | ImportRejection {
  const contact: Omit<ImportedContact, "email"> & { email?: string } = { row, properties: {} }
  const errors: string[] = []

  for (const { index, target } of columns) {
    // An empty cell leaves the field as it is, so a sparse file never wipes stored values.
    const cell = parseCsvText((cells[index] ?? "").trim())
    if (cell === "") continue

    if (target === "email") {
      const email = normalizeEmail(cell)
      if (isEmailAddress(email)) contact.email = email
      else errors.push(`"${cell}" is not an email address.`)
    } else if (target === "status") {
      const status = COPY_STATUSES.find(candidate => candidate === cell.toLowerCase())
      if (status) contact.status = status
      else errors.push(`"${cell}" is no status. Use ${COPY_STATUSES.join(", ")}.`)
    } else if (target === "subscribedAt") {
      const date = new Date(cell)
      if (Number.isNaN(date.getTime())) errors.push(`"${cell}" is not a date.`)
      else contact.subscribedAt = date
    } else if (target === "firstName" || target === "lastName") {
      if (cell.length > CONTACT_NAME_MAX_LENGTH) {
        errors.push(`${target} is longer than ${CONTACT_NAME_MAX_LENGTH} characters.`)
      } else {
        contact[target] = cell
      }
    } else {
      const name = target.slice(PROPERTY_TARGET_PREFIX.length)
      const definition = definitions.find(candidate => candidate.name === name)
      if (!definition) continue

      const result = parseContactPropertyValue(definition, cell)
      if ("message" in result) errors.push(result.message)
      else contact.properties[name] = result.value
    }
  }

  if (contact.email === undefined && errors.length === 0) errors.push("The row has no email.")
  if (contact.email === undefined || errors.length > 0) {
    return { row, email: contact.email, errors }
  }

  return { ...contact, email: contact.email }
}

/**
 * A parsed CSV read as contacts: the first row is the header, every other row a contact. Each
 * row is checked on its own, so a bad row is reported and the rest still import. Answers an
 * `issue` instead when the file or the mapping cannot be used at all. `fields` lists the
 * contact fields a column may map to: a copy passes `CONTACT_COPY_FIELDS`.
 */
export function readContactImport(
  rows: readonly (readonly string[])[],
  definitions: readonly ContactPropertyDefinition[],
  mapping?: ContactImportMapping,
  fields: readonly ImportField[] = CONTACT_IMPORT_FIELDS,
) {
  const [headers, ...data] = rows
  if (!headers) return { issue: "The CSV is empty." }
  if (data.length > MAX_IMPORT_ROWS) {
    return { issue: `The CSV has ${data.length} rows. Import at most ${MAX_IMPORT_ROWS} at once.` }
  }

  const duplicate = findDuplicateHeader(headers)
  if (duplicate !== undefined) {
    return { issue: `The CSV has two columns named "${duplicate}". Rename one and import again.` }
  }

  const resolved = mapping ?? getDefaultImportMapping(headers, definitions, fields)
  const issue = findMappingIssue(headers, resolved, definitions, fields)
  if (issue) return { issue }

  const columns = Object.entries(resolved)
    .filter(([, target]) => target !== "skip")
    .map(([column, target]) => ({ index: headers.indexOf(column), target }))

  const contacts: ImportedContact[] = []
  const rejected: ImportRejection[] = []

  for (const [index, cells] of data.entries()) {
    const result = readRow(cells, index + 2, columns, definitions)
    if ("errors" in result) rejected.push(result)
    else contacts.push(result)
  }

  return { contacts, rejected }
}

/** One address of a copy, its rows merged. */
export interface CopiedContact extends ImportedContact {
  status: CopyStatus
}

/**
 * The rows of a copy, one per address, in the order each address first appears. A row without a
 * status counts as `subscribed`. When a list names an address twice, the strictest status wins
 * (`COPY_STATUSES`), the earliest signup time stays, and the first row's other fields stay.
 */
export function mergeCopiedContacts(contacts: readonly ImportedContact[]) {
  const byEmail = new Map<string, CopiedContact>()

  for (const contact of contacts) {
    const status = contact.status ?? "subscribed"
    const merged = byEmail.get(contact.email)
    if (!merged) {
      byEmail.set(contact.email, { ...contact, status })
      continue
    }

    if (COPY_STATUSES.indexOf(status) > COPY_STATUSES.indexOf(merged.status)) {
      merged.status = status
    }
    if (
      contact.subscribedAt &&
      (!merged.subscribedAt || contact.subscribedAt < merged.subscribedAt)
    ) {
      merged.subscribedAt = contact.subscribedAt
    }
  }

  return [...byEmail.values()]
}

/** The fields of a contact an export writes. */
interface ExportedContact {
  email: string
  firstName: string | null
  lastName: string | null
  status: string
  source: string | null
  properties: ContactProperties
  createdAt: Date
}

/**
 * Contacts as CSV: the contact's own fields, then one column per property, named by the property
 * so the file imports back with the default mapping. Text a contact typed is defused against
 * spreadsheet formulas.
 */
export function formatContactsCsv(
  contacts: readonly ExportedContact[],
  definitions: readonly Pick<ContactPropertyDefinition, "name">[],
) {
  const header = [...CONTACT_FIELD_COLUMNS, ...definitions.map(definition => definition.name)]

  const rows = contacts.map(contact => [
    formatCsvText(contact.email),
    formatCsvText(contact.firstName ?? ""),
    formatCsvText(contact.lastName ?? ""),
    contact.status,
    formatCsvText(contact.source ?? ""),
    contact.createdAt.toISOString(),
    ...definitions.map(({ name }) => {
      const value = contact.properties[name]
      return typeof value === "string" ? formatCsvText(value) : String(value ?? "")
    }),
  ])

  return formatCsv([header, ...rows])
}
