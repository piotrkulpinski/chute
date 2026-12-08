import { DAY_MS } from "@underpin/utils"

/**
 * A workspace's contact property schema and the rules a contact's `properties` follow. Every
 * write of a contact checks its properties here, and a segment or a list filter names only
 * properties the schema defines.
 */

export const CONTACT_PROPERTY_TYPES = ["string", "number", "boolean", "date", "enum"] as const

export type ContactPropertyType = (typeof CONTACT_PROPERTY_TYPES)[number]

/** What a property's value is checked against. */
export interface ContactPropertyDefinition {
  name: string
  type: ContactPropertyType
  /** The allowed values of an `enum` property. Empty for every other type. */
  options: string[]
}

/** A stored property value. A date is stored as a full ISO 8601 string in UTC. */
export type ContactPropertyValue = string | number | boolean

/** A contact's stored properties, keyed by property name. */
export type ContactProperties = Record<string, ContactPropertyValue>

/** A change to a contact's properties: a value sets the property, null removes it. */
export type ContactPropertiesPatch = Record<string, ContactPropertyValue | null>

/** One property a write was refused for, and why. */
export interface ContactPropertyIssue {
  property: string
  message: string
}

/** One condition of a contact list filter, as a caller sends it. */
export interface ContactPropertyCondition {
  property: string
  operator: ContactPropertyOperator
  /** Ignored by `exists` and `notExists`. A string is read as the property's type. */
  value?: ContactPropertyValue
}

/** A condition checked against the schema, with its value in the stored form. */
export interface ResolvedContactPropertyCondition extends ContactPropertyCondition {
  type: ContactPropertyType
  /**
   * The end of a whole day, exclusive, for `eq` and `neq` on a calendar date: the value is the
   * day's start, and the condition matches any time between the two.
   */
  until?: string
}

/** A value checked against its definition, or why it was refused. */
type ValueResult = { value: ContactPropertyValue } | { message: string }

const NAME_PATTERN = /^[a-z][a-z0-9_]*$/

export const CONTACT_PROPERTY_NAME_MAX_LENGTH = 50

/**
 * The columns a contact export writes before the properties. A property cannot take one of these
 * names, so every column of an export has its own header and imports back to the same field.
 */
export const CONTACT_FIELD_COLUMNS = [
  "email",
  "first_name",
  "last_name",
  "status",
  "source",
  "created_at",
] as const

/** A CSV header or a name squashed to letters and digits, so `E-mail`, `Email` and `email` match. */
export function squashColumnName(value: string) {
  return value.toLowerCase().replaceAll(/[^a-z0-9]/g, "")
}

/** The squashed headers an import reads as a contact field rather than a property. */
export const CONTACT_FIELD_HEADERS: Partial<Record<string, "email" | "firstName" | "lastName">> = {
  email: "email",
  emailaddress: "email",
  firstname: "firstName",
  lastname: "lastName",
}

/**
 * The squashed names a property cannot take: the contact fields an import reads and the columns
 * an export writes. A property `First-Name` would otherwise import as the first name.
 */
const RESERVED_NAMES = new Set([
  ...Object.keys(CONTACT_FIELD_HEADERS),
  ...CONTACT_FIELD_COLUMNS.map(squashColumnName),
])

/** What a valid property name is, as a form or an API refusal says it. */
export const CONTACT_PROPERTY_NAME_RULE =
  "Use up to 50 lowercase letters, digits and underscores, starting with a letter. Contact fields such as email and status are taken."

/** The longest string value a property holds. */
const CONTACT_PROPERTY_STRING_MAX_LENGTH = 1000

/** The most values an `enum` property allows, and the longest one. */
export const CONTACT_PROPERTY_MAX_OPTIONS = 100
export const CONTACT_PROPERTY_OPTION_MAX_LENGTH = 100

// A calendar date, or a date and a time with an optional offset.
const DATE_PATTERN =
  /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/

const BOOLEAN_WORDS: Record<string, boolean> = {
  true: true,
  yes: true,
  "1": true,
  false: false,
  no: false,
  "0": false,
}

/** Whether a string is a valid property name. */
export function isContactPropertyName(value: string) {
  return (
    value.length <= CONTACT_PROPERTY_NAME_MAX_LENGTH &&
    NAME_PATTERN.test(value) &&
    !RESERVED_NAMES.has(squashColumnName(value))
  )
}

/**
 * A date or date-time string as a full ISO 8601 string in UTC, or undefined when it is no date.
 * A calendar date reads as midnight UTC, so one stored date compares with another as text.
 */
function parseDate(value: string) {
  if (!DATE_PATTERN.test(value)) return
  const time = Date.parse(value.length === 10 ? `${value}T00:00:00Z` : value)
  if (Number.isNaN(time)) return

  return new Date(time).toISOString()
}

/** What a property of this type takes, for a refusal. */
function formatExpected(definition: ContactPropertyDefinition) {
  switch (definition.type) {
    case "string":
      return `a string of at most ${CONTACT_PROPERTY_STRING_MAX_LENGTH} characters`
    case "number":
      return "a finite number"
    case "boolean":
      return "true or false"
    case "date":
      return "an ISO 8601 date, such as 2026-12-03 or 2026-12-03T10:00:00Z"
    case "enum":
      return `one of ${definition.options.map(option => `"${option}"`).join(", ")}`
  }
}

function refuse(definition: ContactPropertyDefinition): ValueResult {
  return { message: `"${definition.name}" takes ${formatExpected(definition)}.` }
}

/** A JSON value checked against its property, as the value to store or a refusal. */
function checkValue(definition: ContactPropertyDefinition, value: unknown): ValueResult {
  switch (definition.type) {
    case "string":
      return typeof value === "string" && value.length <= CONTACT_PROPERTY_STRING_MAX_LENGTH
        ? { value }
        : refuse(definition)
    case "number":
      return typeof value === "number" && Number.isFinite(value) ? { value } : refuse(definition)
    case "boolean":
      return typeof value === "boolean" ? { value } : refuse(definition)
    case "date": {
      const date = typeof value === "string" ? parseDate(value) : undefined
      return date === undefined ? refuse(definition) : { value: date }
    }
    case "enum":
      return typeof value === "string" && definition.options.includes(value)
        ? { value }
        : refuse(definition)
  }
}

/**
 * Checks a write's properties against the workspace's schema. A property the schema lacks, a
 * value of the wrong type and an `enum` value outside its options are each an issue. A null
 * removes the property. A date comes back as a full ISO string, so every stored date has one
 * form.
 */
export function validateContactProperties(
  definitions: readonly ContactPropertyDefinition[],
  values: Record<string, unknown>,
) {
  const byName = new Map(definitions.map(definition => [definition.name, definition]))
  const properties: ContactPropertiesPatch = {}
  const issues: ContactPropertyIssue[] = []

  for (const [name, value] of Object.entries(values)) {
    const definition = byName.get(name)
    if (!definition) {
      issues.push({
        property: name,
        message: `"${name}" is not a property of this workspace. Add it to the property schema first.`,
      })
      continue
    }

    if (value === null) {
      properties[name] = null
      continue
    }

    const result = checkValue(definition, value)
    if ("message" in result) issues.push({ property: name, message: result.message })
    else properties[name] = result.value
  }

  return { properties, issues }
}

/** A contact's properties after a patch: a value replaces, a null removes. */
export function mergeContactProperties(
  current: ContactProperties,
  patch: ContactPropertiesPatch,
): ContactProperties {
  const merged: ContactProperties = { ...current }

  for (const [name, value] of Object.entries(patch)) {
    if (value === null) delete merged[name]
    else merged[name] = value
  }

  return merged
}

/**
 * A value typed as text, from a CSV cell or a query string, read as its property's type. An
 * empty cell is null. A boolean takes true, false, yes, no, 1 or 0, and an `enum` value matches
 * its option whatever the case.
 */
export function parseContactPropertyValue(
  definition: ContactPropertyDefinition,
  text: string,
): { value: ContactPropertyValue | null } | { message: string } {
  const trimmed = text.trim()
  if (trimmed === "") return { value: null }

  switch (definition.type) {
    case "string":
      return checkValue(definition, trimmed)
    case "number":
      return checkValue(definition, Number(trimmed))
    case "boolean": {
      const value = BOOLEAN_WORDS[trimmed.toLowerCase()]
      return value === undefined ? refuse(definition) : { value }
    }
    case "date":
      return checkValue(definition, trimmed)
    case "enum": {
      const lower = trimmed.toLowerCase()
      const option = definition.options.find(candidate => candidate.toLowerCase() === lower)
      return option === undefined ? refuse(definition) : { value: option }
    }
  }
}

/** How a list filter compares a property with a value. */
export const CONTACT_PROPERTY_OPERATORS = [
  "eq",
  "neq",
  "gt",
  "gte",
  "lt",
  "lte",
  "contains",
  "exists",
  "notExists",
] as const

export type ContactPropertyOperator = (typeof CONTACT_PROPERTY_OPERATORS)[number]

/** The operators that compare no value: they ask whether the contact has the property at all. */
const PRESENCE_OPERATORS = new Set<ContactPropertyOperator>(["exists", "notExists"])

const OPERATORS_BY_TYPE: Record<ContactPropertyType, readonly ContactPropertyOperator[]> = {
  string: ["eq", "neq", "contains", "exists", "notExists"],
  number: ["eq", "neq", "gt", "gte", "lt", "lte", "exists", "notExists"],
  boolean: ["eq", "neq", "exists", "notExists"],
  date: ["eq", "neq", "gt", "gte", "lt", "lte", "exists", "notExists"],
  enum: ["eq", "neq", "exists", "notExists"],
}

/** The operators a filter on a property of this type may use, in the order a menu lists them. */
export function getContactPropertyOperators(type: ContactPropertyType) {
  return OPERATORS_BY_TYPE[type]
}

/** Whether an operator compares a value, so a filter that uses it needs one. */
export function isValueOperator(operator: ContactPropertyOperator) {
  return !PRESENCE_OPERATORS.has(operator)
}

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/

/** A condition's value in the stored form, or why it was refused. */
function readConditionValue(
  definition: ContactPropertyDefinition,
  operator: ContactPropertyOperator,
  value: ContactPropertyValue | undefined,
) {
  // `contains` matches part of a string, so its value need not be a whole valid one.
  if (operator === "contains") return { value: String(value ?? "") }
  if (typeof value === "string") return parseContactPropertyValue(definition, value)

  return checkValue(definition, value)
}

/**
 * A condition on a calendar date, read as the whole UTC day, since a stored date may carry a
 * time: "is on or before Dec 3" includes Dec 3 at 15:00, so `lte` becomes `lt` the next day.
 */
function getDayCondition(
  condition: ResolvedContactPropertyCondition & { value: string },
): ResolvedContactPropertyCondition {
  const nextDay = new Date(Date.parse(condition.value) + DAY_MS).toISOString()

  switch (condition.operator) {
    case "eq":
    case "neq":
      return { ...condition, until: nextDay }
    case "gt":
      return { ...condition, operator: "gte", value: nextDay }
    case "lte":
      return { ...condition, operator: "lt", value: nextDay }
    default:
      return condition
  }
}

/**
 * Checks a list filter's conditions against the schema: each names a property the schema has,
 * uses an operator its type allows and, unless it asks only whether the property is set, carries
 * a value of that type. A calendar date compares by whole day. Answers the conditions ready to
 * query, or the issues.
 */
export function resolveContactPropertyConditions(
  definitions: readonly ContactPropertyDefinition[],
  conditions: readonly ContactPropertyCondition[],
) {
  const byName = new Map(definitions.map(definition => [definition.name, definition]))
  const resolved: ResolvedContactPropertyCondition[] = []
  const issues: ContactPropertyIssue[] = []

  for (const { property, operator, value } of conditions) {
    const definition = byName.get(property)
    if (!definition) {
      issues.push({ property, message: `"${property}" is not a property of this workspace.` })
      continue
    }

    if (!OPERATORS_BY_TYPE[definition.type].includes(operator)) {
      issues.push({
        property,
        message: `A ${definition.type} property cannot be filtered with "${operator}".`,
      })
      continue
    }

    if (!isValueOperator(operator)) {
      resolved.push({ property, type: definition.type, operator })
      continue
    }

    const result = readConditionValue(definition, operator, value)

    if ("message" in result) {
      issues.push({ property, message: result.message })
    } else if (result.value === null || result.value === "") {
      issues.push({ property, message: `Filter "${property}" with a value.` })
    } else if (
      definition.type === "date" &&
      typeof value === "string" &&
      DAY_PATTERN.test(value.trim()) &&
      typeof result.value === "string"
    ) {
      resolved.push(
        getDayCondition({ property, type: definition.type, operator, value: result.value }),
      )
    } else {
      resolved.push({ property, type: definition.type, operator, value: result.value })
    }
  }

  return { conditions: resolved, issues }
}

/** The issues as one sentence each, for a refusal that lists them. */
export function formatContactPropertyIssues(issues: readonly ContactPropertyIssue[]) {
  return issues.map(issue => issue.message).join(" ")
}
