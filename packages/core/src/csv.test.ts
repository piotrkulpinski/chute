import { describe, expect, test } from "bun:test"
import { formatCsv, formatCsvText, parseCsv, parseCsvText } from "./csv"

const BYTE_ORDER_MARK = String.fromCodePoint(0xfeff)

describe("parseCsv", () => {
  test("reads rows of comma-separated fields", () => {
    expect(parseCsv("email,plan\na@example.com,pro\n")).toEqual([
      ["email", "plan"],
      ["a@example.com", "pro"],
    ])
  })

  test("reads quoted fields with commas, doubled quotes and line breaks", () => {
    expect(parseCsv('name,note\n"Doe, Jane","She said ""hi""\nthen left"\n')).toEqual([
      ["name", "note"],
      ["Doe, Jane", 'She said "hi"\nthen left'],
    ])
  })

  test("reads CRLF line endings, drops a byte order mark and skips blank lines", () => {
    expect(parseCsv(`${BYTE_ORDER_MARK}email\r\n\r\na@example.com\r\n`)).toEqual([
      ["email"],
      ["a@example.com"],
    ])
  })

  test("keeps empty fields and a last row without a line break", () => {
    expect(parseCsv("a,,c\n,b,")).toEqual([
      ["a", "", "c"],
      ["", "b", ""],
    ])
  })

  test("throws on a quoted field that never closes", () => {
    expect(() => parseCsv('email\n"a@example.com')).toThrow("never closes")
  })
})

describe("formatCsv", () => {
  test("quotes only the fields that need it, and round-trips through parseCsv", () => {
    const rows = [
      ["email", "note"],
      ["a@example.com", 'Says "hi", twice\nand leaves'],
    ]

    const text = formatCsv(rows)

    expect(text).toBe('email,note\r\na@example.com,"Says ""hi"", twice\nand leaves"\r\n')
    expect(parseCsv(text)).toEqual(rows)
  })
})

describe("formatCsvText", () => {
  test("defuses a value a spreadsheet would run as a formula", () => {
    expect(formatCsvText("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)")
    expect(formatCsvText("@SUM(A1)")).toBe("'@SUM(A1)")
    expect(formatCsvText("Acme")).toBe("Acme")
  })
})

describe("parseCsvText", () => {
  test("undoes formatCsvText and leaves other apostrophes alone", () => {
    expect(parseCsvText(formatCsvText("=x@example.com"))).toBe("=x@example.com")
    expect(parseCsvText("'quoted'")).toBe("'quoted'")
  })
})
