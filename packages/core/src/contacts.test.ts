import { describe, expect, test } from "bun:test"
import type { ContactPropertyDefinition } from "./contact-properties"
import {
  CONTACT_COPY_FIELDS,
  formatContactsCsv,
  getDefaultImportMapping,
  MAX_IMPORT_ROWS,
  mergeCopiedContacts,
  readContactImport,
} from "./contacts"
import { parseCsv } from "./csv"

const SCHEMA: ContactPropertyDefinition[] = [
  { name: "plan", type: "enum", options: ["free", "pro"] },
  { name: "seats", type: "number", options: [] },
]

describe("getDefaultImportMapping", () => {
  test("maps columns named like a contact field or a property, and skips the rest", () => {
    expect(
      getDefaultImportMapping(["E-mail", "First name", "last_name", "Plan", "Notes"], SCHEMA),
    ).toEqual({
      "E-mail": "email",
      "First name": "firstName",
      last_name: "lastName",
      Plan: "properties.plan",
      Notes: "skip",
    })
  })
})

describe("readContactImport", () => {
  test("reads each row through the mapping, normalizing the address and the values", () => {
    const result = readContactImport(
      [
        ["Email", "Name", "Tier", "Seats"],
        [" Jane@Example.com ", "Jane", "PRO", "3"],
      ],
      SCHEMA,
      { Email: "email", Name: "firstName", Tier: "properties.plan", Seats: "properties.seats" },
    )

    expect(result).toEqual({
      contacts: [
        {
          row: 2,
          email: "jane@example.com",
          firstName: "Jane",
          properties: { plan: "pro", seats: 3 },
        },
      ],
      rejected: [],
    })
  })

  test("rejects bad rows with every reason and still reads the good ones", () => {
    const result = readContactImport(
      [
        ["email", "plan", "seats"],
        ["a@example.com", "free", "1"],
        ["not-an-address", "gold", "many"],
        ["", "pro", "2"],
        ["b@example.com", "pro", ""],
      ],
      SCHEMA,
    )

    expect(result.contacts?.map(contact => contact.email)).toEqual([
      "a@example.com",
      "b@example.com",
    ])
    expect(result.rejected).toEqual([
      {
        row: 3,
        email: undefined,
        errors: [
          '"not-an-address" is not an email address.',
          expect.stringContaining('"plan"'),
          expect.stringContaining('"seats"'),
        ],
      },
      { row: 4, email: undefined, errors: ["The row has no email."] },
    ])
  })

  test("leaves a property out when its cell is empty, so the stored value stays", () => {
    const result = readContactImport(
      [
        ["email", "plan"],
        ["a@example.com", ""],
      ],
      SCHEMA,
    )
    expect(result.contacts?.[0]?.properties).toEqual({})
  })

  test("refuses a mapping without an email column", () => {
    expect(readContactImport([["name"], ["Jane"]], SCHEMA)).toEqual({
      issue: "Map one column to email.",
    })
  })

  test("refuses a mapping that names a missing column or an unknown target", () => {
    expect(readContactImport([["email"]], SCHEMA, { mail: "email" })).toEqual({
      issue: 'The CSV has no column "mail".',
    })
    expect(
      readContactImport([["email", "x"]], SCHEMA, { email: "email", x: "properties.country" }),
    ).toHaveProperty("issue", expect.stringContaining("properties.country"))
  })

  test("refuses two columns mapped to one field", () => {
    expect(readContactImport([["a", "b"]], SCHEMA, { a: "email", b: "email" })).toHaveProperty(
      "issue",
      expect.stringContaining("Two columns"),
    )
  })

  test("refuses a file with two columns of one header", () => {
    expect(readContactImport([["email", "plan", "plan"]], SCHEMA)).toHaveProperty(
      "issue",
      expect.stringContaining('two columns named "plan"'),
    )
  })

  test("refuses an empty file and one past the row limit", () => {
    expect(readContactImport([], SCHEMA)).toEqual({ issue: "The CSV is empty." })

    const rows = [
      ["email"],
      ...Array.from({ length: MAX_IMPORT_ROWS + 1 }, () => ["a@example.com"]),
    ]
    expect(readContactImport(rows, SCHEMA)).toHaveProperty("issue")
  })
})

describe("formatContactsCsv", () => {
  test("writes the fields and one column per property, and imports back as it was", () => {
    const text = formatContactsCsv(
      [
        {
          email: "=jane@example.com",
          firstName: "=Jane",
          lastName: null,
          status: "active",
          source: "import",
          properties: { plan: "pro", seats: 3 },
          createdAt: new Date("2026-12-01T10:00:00Z"),
        },
      ],
      SCHEMA,
    )

    const rows = parseCsv(text)
    expect(rows).toEqual([
      ["email", "first_name", "last_name", "status", "source", "created_at", "plan", "seats"],
      [
        "'=jane@example.com",
        "'=Jane",
        "",
        "active",
        "import",
        "2026-12-01T10:00:00.000Z",
        "pro",
        "3",
      ],
    ])
    expect(readContactImport(rows, SCHEMA).contacts?.[0]).toMatchObject({
      email: "=jane@example.com",
      firstName: "=Jane",
      properties: { plan: "pro", seats: 3 },
    })
  })
})

describe("readContactImport for a copy", () => {
  // An export from a newsletter tool, with the address's state and its signup time.
  const EXPORT = [
    ["Email", "Status", "Subscribed at", "Plan"],
    ["ann@example.com", "Subscribed", "2025-03-01T10:00:00Z", "pro"],
    ["bob@example.com", "unsubscribed", "", ""],
    ["cid@example.com", "", "", ""],
    ["dan@example.com", "bounced", "", ""],
    ["eve@example.com", "complained", "2025-01-01", ""],
    ["fay@example.com", "pending", "", ""],
    ["gus@example.com", "", "yesterday", ""],
  ]

  test("maps status and signup time by default and reads each row's state", () => {
    const result = readContactImport(EXPORT, SCHEMA, undefined, CONTACT_COPY_FIELDS)

    expect(result.contacts).toEqual([
      {
        row: 2,
        email: "ann@example.com",
        status: "subscribed",
        subscribedAt: new Date("2025-03-01T10:00:00Z"),
        properties: { plan: "pro" },
      },
      { row: 3, email: "bob@example.com", status: "unsubscribed", properties: {} },
      { row: 4, email: "cid@example.com", properties: {} },
      { row: 5, email: "dan@example.com", status: "bounced", properties: {} },
      {
        row: 6,
        email: "eve@example.com",
        status: "complained",
        subscribedAt: new Date("2025-01-01"),
        properties: {},
      },
    ])
    expect(result.rejected).toEqual([
      {
        row: 7,
        email: "fay@example.com",
        errors: ['"pending" is no status. Use subscribed, unsubscribed, bounced, complained.'],
      },
      { row: 8, email: "gus@example.com", errors: ['"yesterday" is not a date.'] },
    ])
  })

  test("keeps status and signup time out of a plain import", () => {
    expect(getDefaultImportMapping(["email", "status", "subscribed_at"], SCHEMA)).toEqual({
      email: "email",
      status: "skip",
      subscribed_at: "skip",
    })
    expect(
      readContactImport([["email", "status"]], SCHEMA, { email: "email", status: "status" }),
    ).toHaveProperty("issue")
  })
})

describe("mergeCopiedContacts", () => {
  test("keeps one row per address, with the strictest status and the earliest signup", () => {
    const merged = mergeCopiedContacts([
      {
        row: 2,
        email: "ann@example.com",
        firstName: "Ann",
        status: "subscribed",
        subscribedAt: new Date("2025-05-01"),
        properties: {},
      },
      { row: 3, email: "bob@example.com", properties: {} },
      {
        row: 4,
        email: "ann@example.com",
        firstName: "Annie",
        status: "unsubscribed",
        subscribedAt: new Date("2025-01-01"),
        properties: {},
      },
      { row: 5, email: "ann@example.com", status: "subscribed", properties: {} },
      { row: 6, email: "bob@example.com", status: "complained", properties: {} },
      { row: 7, email: "bob@example.com", status: "bounced", properties: {} },
    ])

    expect(merged).toEqual([
      {
        row: 2,
        email: "ann@example.com",
        firstName: "Ann",
        status: "unsubscribed",
        subscribedAt: new Date("2025-01-01"),
        properties: {},
      },
      { row: 3, email: "bob@example.com", status: "complained", properties: {} },
    ])
  })
})
