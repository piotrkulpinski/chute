import { describe, expect, test } from "bun:test"
import {
  type ContactPropertyDefinition,
  getContactPropertyOperators,
  isContactPropertyName,
  mergeContactProperties,
  parseContactPropertyValue,
  resolveContactPropertyConditions,
  validateContactProperties,
} from "./contact-properties"

const SCHEMA: ContactPropertyDefinition[] = [
  { name: "company", type: "string", options: [] },
  { name: "seats", type: "number", options: [] },
  { name: "is_trial", type: "boolean", options: [] },
  { name: "renews_on", type: "date", options: [] },
  { name: "plan", type: "enum", options: ["free", "pro"] },
]

function getDefinition(name: string) {
  const definition = SCHEMA.find(candidate => candidate.name === name)
  if (!definition) throw new Error(`No property ${name} in the test schema`)
  return definition
}

describe("isContactPropertyName", () => {
  test("accepts lowercase words joined by underscores", () => {
    expect(isContactPropertyName("plan")).toBe(true)
    expect(isContactPropertyName("renews_on_2")).toBe(true)
  })

  test("refuses capitals, a leading digit, other characters and long names", () => {
    expect(isContactPropertyName("Plan")).toBe(false)
    expect(isContactPropertyName("2fa")).toBe(false)
    expect(isContactPropertyName("first-name")).toBe(false)
    expect(isContactPropertyName("")).toBe(false)
    expect(isContactPropertyName("a".repeat(51))).toBe(false)
  })

  test("refuses the names of the columns an export writes before the properties", () => {
    expect(isContactPropertyName("status")).toBe(false)
    expect(isContactPropertyName("created_at")).toBe(false)
  })

  test("refuses a name an import reads as a contact field once squashed", () => {
    expect(isContactPropertyName("firstname")).toBe(false)
    expect(isContactPropertyName("email_address")).toBe(false)
    expect(isContactPropertyName("e_mail")).toBe(false)
    expect(isContactPropertyName("createdat")).toBe(false)
    expect(isContactPropertyName("email_opt_in")).toBe(true)
  })
})

describe("validateContactProperties", () => {
  test("accepts a value of each type", () => {
    const { properties, issues } = validateContactProperties(SCHEMA, {
      company: "Acme",
      seats: 12,
      is_trial: false,
      renews_on: "2027-01-31",
      plan: "pro",
    })

    expect(issues).toEqual([])
    expect(properties).toEqual({
      company: "Acme",
      seats: 12,
      is_trial: false,
      renews_on: "2027-01-31T00:00:00.000Z",
      plan: "pro",
    })
  })

  test("refuses a property the schema lacks", () => {
    const { properties, issues } = validateContactProperties(SCHEMA, { country: "PL" })

    expect(properties).toEqual({})
    expect(issues).toEqual([{ property: "country", message: expect.stringContaining("country") }])
  })

  test("refuses a value of the wrong type", () => {
    const { issues } = validateContactProperties(SCHEMA, {
      company: 42,
      seats: "12",
      is_trial: "yes",
      renews_on: "next week",
    })

    expect(issues.map(issue => issue.property)).toEqual([
      "company",
      "seats",
      "is_trial",
      "renews_on",
    ])
  })

  test("refuses a number that is not finite and a string past the length limit", () => {
    const { issues } = validateContactProperties(SCHEMA, {
      seats: Number.POSITIVE_INFINITY,
      company: "a".repeat(1001),
    })

    expect(issues.map(issue => issue.property)).toEqual(["seats", "company"])
  })

  test("refuses an enum value outside its options, naming the options", () => {
    const { issues } = validateContactProperties(SCHEMA, { plan: "enterprise" })

    expect(issues).toEqual([
      { property: "plan", message: expect.stringContaining('"free", "pro"') },
    ])
  })

  test("refuses an enum value that differs from its option only by case", () => {
    const { issues } = validateContactProperties(SCHEMA, { plan: "Pro" })
    expect(issues).toHaveLength(1)
  })

  test("refuses an impossible calendar date", () => {
    const { issues } = validateContactProperties(SCHEMA, { renews_on: "2027-13-45" })
    expect(issues).toHaveLength(1)
  })

  test("keeps a null, which removes the property", () => {
    const { properties, issues } = validateContactProperties(SCHEMA, { plan: null })

    expect(issues).toEqual([])
    expect(properties).toEqual({ plan: null })
  })

  test("stores a date with an offset in UTC", () => {
    const { properties } = validateContactProperties(SCHEMA, {
      renews_on: "2027-01-31T10:00:00+02:00",
    })

    expect(properties.renews_on).toBe("2027-01-31T08:00:00.000Z")
  })
})

describe("mergeContactProperties", () => {
  test("replaces a value, adds a new one and removes one patched to null", () => {
    const merged = mergeContactProperties(
      { plan: "free", seats: 2, company: "Acme" },
      { plan: "pro", is_trial: true, company: null },
    )

    expect(merged).toEqual({ plan: "pro", seats: 2, is_trial: true })
  })
})

describe("parseContactPropertyValue", () => {
  test("reads an empty cell as null", () => {
    expect(parseContactPropertyValue(getDefinition("seats"), "  ")).toEqual({ value: null })
  })

  test("reads numbers, booleans and dates from text", () => {
    expect(parseContactPropertyValue(getDefinition("seats"), "12.5")).toEqual({ value: 12.5 })
    expect(parseContactPropertyValue(getDefinition("is_trial"), "Yes")).toEqual({ value: true })
    expect(parseContactPropertyValue(getDefinition("is_trial"), "0")).toEqual({ value: false })
    expect(parseContactPropertyValue(getDefinition("renews_on"), "2027-01-31")).toEqual({
      value: "2027-01-31T00:00:00.000Z",
    })
  })

  test("matches an enum option whatever the case and answers the option's own spelling", () => {
    expect(parseContactPropertyValue(getDefinition("plan"), "PRO")).toEqual({ value: "pro" })
  })

  test("refuses text that is not of the type", () => {
    expect(parseContactPropertyValue(getDefinition("seats"), "twelve")).toHaveProperty("message")
    expect(parseContactPropertyValue(getDefinition("is_trial"), "maybe")).toHaveProperty("message")
    expect(parseContactPropertyValue(getDefinition("plan"), "gold")).toHaveProperty("message")
  })
})

describe("getContactPropertyOperators", () => {
  test("offers comparisons only to numbers and dates, and contains only to strings", () => {
    expect(getContactPropertyOperators("number")).toContain("gt")
    expect(getContactPropertyOperators("date")).toContain("lte")
    expect(getContactPropertyOperators("enum")).not.toContain("gt")
    expect(getContactPropertyOperators("string")).toContain("contains")
    expect(getContactPropertyOperators("boolean")).not.toContain("contains")
  })
})

describe("resolveContactPropertyConditions", () => {
  test("reads a value sent as text as the property's type", () => {
    const { conditions, issues } = resolveContactPropertyConditions(SCHEMA, [
      { property: "seats", operator: "gte", value: "10" },
      { property: "is_trial", operator: "eq", value: "true" },
      { property: "plan", operator: "exists" },
    ])

    expect(issues).toEqual([])
    expect(conditions).toEqual([
      { property: "seats", type: "number", operator: "gte", value: 10 },
      { property: "is_trial", type: "boolean", operator: "eq", value: true },
      { property: "plan", type: "enum", operator: "exists" },
    ])
  })

  test("reads a calendar day as the whole UTC day", () => {
    const { conditions } = resolveContactPropertyConditions(SCHEMA, [
      { property: "renews_on", operator: "eq", value: "2026-12-03" },
      { property: "renews_on", operator: "gt", value: "2026-12-03" },
      { property: "renews_on", operator: "lte", value: "2026-12-03" },
      { property: "renews_on", operator: "gte", value: "2026-12-03" },
      { property: "renews_on", operator: "lt", value: "2026-12-03T12:00:00Z" },
    ])

    const start = "2026-12-03T00:00:00.000Z"
    const end = "2026-12-04T00:00:00.000Z"
    expect(conditions.map(({ operator, value, until }) => ({ operator, value, until }))).toEqual([
      { operator: "eq", value: start, until: end },
      { operator: "gte", value: end, until: undefined },
      { operator: "lt", value: end, until: undefined },
      { operator: "gte", value: start, until: undefined },
      { operator: "lt", value: "2026-12-03T12:00:00.000Z", until: undefined },
    ])
  })

  test("refuses an unknown property, an operator the type lacks and a missing value", () => {
    const { conditions, issues } = resolveContactPropertyConditions(SCHEMA, [
      { property: "country", operator: "eq", value: "PL" },
      { property: "plan", operator: "gt", value: "free" },
      { property: "seats", operator: "eq" },
      { property: "plan", operator: "eq", value: "gold" },
    ])

    expect(conditions).toEqual([])
    expect(issues.map(issue => issue.property)).toEqual(["country", "plan", "seats", "plan"])
  })
})
